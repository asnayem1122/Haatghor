import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { SteadfastCourierAdapter } from "@haatghor/courier";
import {
  applyCourierWebhookEvent,
  getCourierWebhookAuthConfig,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";

const MAX_WEBHOOK_BODY_BYTES = 65_536;
const uuidSchema = z.string().uuid();

function noStoreText(body: string, status: number): NextResponse {
  return new NextResponse(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function noStoreJson(
  data: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...(extraHeaders ?? {}),
    },
  });
}

function hasNonEmptyBearerAuth(header: string | null): boolean {
  if (!header) {
    return false;
  }
  return /^Bearer\s+\S+$/i.test(header.trim());
}

async function readBoundedBodyText(
  request: NextRequest,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false }> {
  const rawContentLength = request.headers.get("content-length");
  if (rawContentLength !== null) {
    const declaredBytes = Number(rawContentLength);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      return { ok: false };
    }
  }

  if (!request.body) {
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      return { ok: false };
    }
    return { ok: true, text };
  }

  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for (;;) {
    const chunkResult = await reader.read();
    if (chunkResult.done) {
      break;
    }
    totalBytes += chunkResult.value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { ok: false };
    }
    chunks.push(Buffer.from(chunkResult.value));
  }

  return { ok: true, text: Buffer.concat(chunks).toString("utf8") };
}

export async function POST(
  request: NextRequest,
  context: {
    params: Promise<{ provider: string; tenantId: string }>;
  },
): Promise<NextResponse> {
  // 1. Pre-DB surface and provider assertions.
  if (request.headers.get("x-haatghor-surface") !== "api") {
    return noStoreText("Not Found", 404);
  }

  const { provider, tenantId } = await context.params;
  if (provider !== "steadfast") {
    return noStoreText("Not Found", 404);
  }

  // 2. Pre-DB UUID + Authorization header checks (uniform 401 prevents enumeration).
  const parsedTenantId = uuidSchema.safeParse(tenantId);
  if (
    !parsedTenantId.success ||
    !hasNonEmptyBearerAuth(request.headers.get("authorization"))
  ) {
    return noStoreJson({ error: "Unauthorized" }, 401);
  }

  // 3. Enforce 64 KB raw payload limit before touching PostgreSQL.
  const bodyResult = await readBoundedBodyText(
    request,
    MAX_WEBHOOK_BODY_BYTES,
  );
  if (!bodyResult.ok) {
    return noStoreJson({ error: "Payload Too Large" }, 413);
  }

  const adapter = new SteadfastCourierAdapter();

  try {
    const outcome = await withTenant(parsedTenantId.data, async (tx) => {
      const authConfig = await getCourierWebhookAuthConfig(
        tx,
        parsedTenantId.data,
        "steadfast",
      );
      if (!authConfig || !authConfig.isActive) {
        return { kind: "unauthorized" as const };
      }

      const verification = adapter.verifyWebhook(
        request.headers,
        bodyResult.text,
        authConfig.webhookSecretHash,
      );
      if (!verification.valid || !verification.event) {
        return { kind: "unauthorized" as const };
      }

      const applied = await applyCourierWebhookEvent(tx, parsedTenantId.data, {
        provider: "steadfast",
        consignmentId: verification.event.consignmentId,
        invoice: verification.event.invoice,
        nextStatus: verification.event.status,
        rawStatus: verification.event.rawStatus,
        trackingMessage: verification.event.trackingMessage,
        rawPayload: verification.event.rawPayload,
      });

      return { kind: "applied" as const, applied };
    });

    if (outcome.kind === "unauthorized") {
      return noStoreJson({ error: "Unauthorized" }, 401);
    }

    if (outcome.applied.retryAfterSeconds !== null) {
      return noStoreJson(
        { error: "Shipment dispatch in progress. Retry shortly." },
        503,
        { "Retry-After": String(outcome.applied.retryAfterSeconds) },
      );
    }

    return noStoreJson(
      {
        ok: true,
        matched: outcome.applied.matched,
        updated: outcome.applied.updated,
      },
      200,
    );
  } catch (error: unknown) {
    console.error(
      JSON.stringify({
        level: "error",
        component: "steadfast_webhook",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    return noStoreJson({ error: "Internal server error" }, 500);
  }
}
