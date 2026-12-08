import type { NextRequest, NextResponse } from "next/server";
import { placeGuestManualMfsOrder } from "@haatghor/db";
import { mfsCheckoutRequestSchema } from "@haatghor/shared";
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
    const parsed = mfsCheckoutRequestSchema.parse(body);
    const result = await placeGuestManualMfsOrder(ctx.tenantId, parsed);

    return noStoreJson(
      {
        created: result.created,
        order: {
          id: result.order.id,
          orderNumber: result.order.orderNumber,
          customerName: result.order.customerName,
          customerPhone: result.order.customerPhone,
          deliveryZone: result.order.deliveryZone,
          deliveryAddress: result.order.deliveryAddress,
          customerNote: result.order.customerNote,
          paymentMethod: result.order.paymentMethod,
          paymentStatus: result.order.paymentStatus,
          orderStatus: result.order.orderStatus,
          mfsProvider: result.order.mfsProvider,
          mfsReceiverNumber: result.order.mfsReceiverNumber,
          mfsSenderPhone: result.order.mfsSenderPhone,
          mfsTrxId: result.order.mfsTrxId,
          couponCode: result.order.couponCode,
          subtotalPaisa: result.order.subtotalPaisa,
          bundleDiscountPaisa: result.order.bundleDiscountPaisa,
          couponDiscountPaisa: result.order.couponDiscountPaisa,
          deliveryFeePaisa: result.order.deliveryFeePaisa,
          totalPaisa: result.order.totalPaisa,
          createdAt: result.order.createdAt.toISOString(),
        },
        receiptToken: result.receiptToken,
      },
      result.created ? 201 : 200,
    );
  } catch (error: unknown) {
    return handleStorefrontError(error);
  }
}
