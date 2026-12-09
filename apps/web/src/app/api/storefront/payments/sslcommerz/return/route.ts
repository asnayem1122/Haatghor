import { NextResponse, type NextRequest } from "next/server";
import { processSslCommerzReturn } from "@/lib/byog-payment";
import {
  MAX_BOUNDED_BODY_BYTES,
  readBoundedBodyText,
} from "@/lib/request-helpers";
import { requireStorefrontRequestContext } from "@/lib/storefront-api";

function relativeRedirect303(location: string): NextResponse {
  return new NextResponse(null, {
    status: 303,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function parseOutcome(raw: string | null): "success" | "fail" | "cancel" {
  if (raw === "fail") {
    return "fail";
  }
  if (raw === "cancel") {
    return "cancel";
  }
  return "success";
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ctx = requireStorefrontRequestContext(request);
  if (!ctx.ok) {
    return ctx.response;
  }

  const bodyResult = await readBoundedBodyText(
    request,
    MAX_BOUNDED_BODY_BYTES,
  );
  if (!bodyResult.ok) {
    return new NextResponse("Payload Too Large", {
      status: 413,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const params = new URLSearchParams(bodyResult.text);
  const payload: Record<string, string> = {};
  for (const [key, value] of params.entries()) {
    payload[key] = value;
  }

  const outcome = parseOutcome(request.nextUrl.searchParams.get("outcome"));

  try {
    const result = await processSslCommerzReturn({
      tenantId: ctx.tenantId,
      outcome,
      payload,
    });

    if (result.kind === "not_found") {
      return relativeRedirect303("/");
    }

    return relativeRedirect303(
      `/orders/${encodeURIComponent(result.orderNumber)}?payment=${encodeURIComponent(result.paymentQuery)}`,
    );
  } catch (error: unknown) {
    console.error(
      JSON.stringify({
        level: "error",
        component: "sslcommerz_return",
        tenantId: ctx.tenantId,
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    const tranId = payload.tran_id?.trim();
    if (tranId) {
      return relativeRedirect303(
        `/orders/${encodeURIComponent(tranId)}?payment=reconciling`,
      );
    }
    return relativeRedirect303("/");
  }
}
