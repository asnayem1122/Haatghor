import type { NextRequest, NextResponse } from "next/server";
import { quoteStorefrontCart, withTenant } from "@haatghor/db";
import { cartQuoteRequestSchema } from "@haatghor/shared";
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
    const parsed = cartQuoteRequestSchema.parse(body);
    const quote = await withTenant(ctx.tenantId, (tx) =>
      quoteStorefrontCart(tx, ctx.tenantId, parsed),
    );
    return noStoreJson(quote, 200);
  } catch (error: unknown) {
    return handleStorefrontError(error);
  }
}
