import type { NextRequest } from "next/server";
import { z } from "zod";
import { deleteCoupon, updateCoupon } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { DISCOUNT_TYPES, paisaSchema } from "@haatghor/shared";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

const updateCouponSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(2)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/)
    .optional(),
  discountType: z.enum(DISCOUNT_TYPES).optional(),
  discountValue: z.number().int().positive().optional(),
  maxDiscountPaisa: z.number().int().positive().nullable().optional(),
  minOrderPaisa: paisaSchema.optional(),
  startsAt: z.coerce.date().nullable().optional(),
  expiresAt: z.coerce.date().nullable().optional(),
  maxUses: z.number().int().positive().nullable().optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireMerchantSession(["owner", "manager"], {
      isMutation: true,
    });
    const { id } = await context.params;
    const input = updateCouponSchema.parse(await parseJsonBody(request));
    const coupon = await withTenant(session.tenantId, (tx) =>
      updateCoupon(tx, session.tenantId, id, input),
    );
    if (!coupon) {
      return noStoreJson({ error: "Coupon not found." }, 404);
    }
    return noStoreJson({ coupon });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireMerchantSession(["owner", "manager"], {
      isMutation: true,
    });
    const { id } = await context.params;
    const deleted = await withTenant(session.tenantId, (tx) =>
      deleteCoupon(tx, session.tenantId, id),
    );
    if (!deleted) {
      return noStoreJson({ error: "Coupon not found." }, 404);
    }
    return noStoreJson({ deleted: true });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
