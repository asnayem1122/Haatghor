import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { AppError } from "@haatghor/shared";
import { processSslCommerzIpn } from "@/lib/byog-payment";
import {
  MAX_BOUNDED_BODY_BYTES,
  readBoundedBodyText,
} from "@/lib/request-helpers";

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

export async function POST(
  request: NextRequest,
  context: {
    params: Promise<{ provider: string; tenantId: string }>;
  },
): Promise<NextResponse> {
  if (request.headers.get("x-haatghor-surface") !== "api") {
    return noStoreText("Not Found", 404);
  }

  const { provider, tenantId } = await context.params;
  if (provider !== "sslcommerz") {
    return noStoreText("Not Found", 404);
  }

  const parsedTenantId = uuidSchema.safeParse(tenantId);
  if (!parsedTenantId.success) {
    return noStoreJson({ error: "Unauthorized" }, 401);
  }

  const bodyResult = await readBoundedBodyText(
    request,
    MAX_BOUNDED_BODY_BYTES,
  );
  if (!bodyResult.ok) {
    return noStoreJson({ error: "Payload Too Large" }, 413);
  }

  const params = new URLSearchParams(bodyResult.text);
  const payload: Record<string, string> = {};
  for (const [key, value] of params.entries()) {
    payload[key] = value;
  }

  if (!payload.tran_id?.trim() || !payload.verify_sign?.trim()) {
    return noStoreJson(
      { error: "Malformed SSLCommerz IPN payload: tran_id and verify_sign are required." },
      400,
    );
  }

  try {
    const result = await processSslCommerzIpn({
      tenantId: parsedTenantId.data,
      payload,
    });

    if (result.kind === "unauthorized") {
      return noStoreJson({ error: "Unauthorized" }, 401);
    }
    if (result.kind === "not_found") {
      return noStoreJson({ error: "Order not found" }, 404);
    }
    if (result.kind === "validation_mismatch") {
      return noStoreJson({ error: result.reason }, 422);
    }
    if (result.kind === "retryable_503") {
      return noStoreJson(
        { error: "Gateway validation temporarily unavailable; queued for reconciliation." },
        503,
        { "Retry-After": "5" },
      );
    }

    return noStoreJson(
      {
        ok: true,
        outcome: result.outcome,
        orderNumber: result.orderNumber,
      },
      200,
    );
  } catch (error: unknown) {
    if (error instanceof AppError) {
      return noStoreJson(
        { error: error.message, code: error.code },
        error.statusCode,
      );
    }

    console.error(
      JSON.stringify({
        level: "error",
        component: "sslcommerz_ipn_webhook",
        tenantId: parsedTenantId.data,
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    return noStoreJson({ error: "Internal server error" }, 500);
  }
}
