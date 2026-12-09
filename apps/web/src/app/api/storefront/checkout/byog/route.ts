import { NextResponse, type NextRequest } from "next/server";
import { byogCheckoutRequestSchema, StorefrontAppError } from "@haatghor/shared";
import { initiateByogCheckout } from "@/lib/byog-payment";
import {
  buildApiIpnUrl,
  buildPendingReceiptCookieName,
  buildPublicStorefrontOrigin,
  isSecureRequestProtocol,
  PENDING_RECEIPT_COOKIE_MAX_AGE_SECONDS,
} from "@/lib/request-helpers";
import {
  handleStorefrontError,
  noStoreJson,
  parseStorefrontJsonBody,
  requireStorefrontRequestContext,
} from "@/lib/storefront-api";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ctx = requireStorefrontRequestContext(request);
  if (!ctx.ok) {
    return ctx.response;
  }

  try {
    const body = await parseStorefrontJsonBody(request);
    const parsed = byogCheckoutRequestSchema.parse(body);

    const storefrontOrigin = buildPublicStorefrontOrigin(request);
    const returnBase = `${storefrontOrigin}/api/storefront/payments/sslcommerz/return`;
    const result = await initiateByogCheckout({
      tenantId: ctx.tenantId,
      input: parsed,
      successUrl: `${returnBase}?outcome=success`,
      failUrl: `${returnBase}?outcome=fail`,
      cancelUrl: `${returnBase}?outcome=cancel`,
      ipnUrl: buildApiIpnUrl(request, ctx.tenantId),
    });

    const response = noStoreJson(
      {
        created: result.created,
        orderNumber: result.orderNumber,
        redirectUrl: result.redirectUrl,
      },
      result.created ? 201 : 200,
    );

    response.cookies.set(
      buildPendingReceiptCookieName(result.orderNumber),
      result.receiptToken,
      {
        httpOnly: true,
        sameSite: "lax",
        path: `/orders/${encodeURIComponent(result.orderNumber)}`,
        maxAge: PENDING_RECEIPT_COOKIE_MAX_AGE_SECONDS,
        secure: isSecureRequestProtocol(request),
      },
    );

    return response;
  } catch (error: unknown) {
    if (
      error instanceof StorefrontAppError &&
      error.code === "PAYMENT_INIT_IN_PROGRESS"
    ) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        {
          status: 503,
          headers: {
            "Cache-Control": "no-store",
            "Retry-After": "2",
          },
        },
      );
    }
    return handleStorefrontError(error);
  }
}
