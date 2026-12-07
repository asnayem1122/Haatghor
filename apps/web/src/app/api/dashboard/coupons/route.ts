import type { NextRequest } from "next/server";
import { createCoupon, listCoupons } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { couponSchema } from "@haatghor/shared";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

export async function GET() {
  try {
    const session = await requireMerchantSession(["owner", "manager", "packer"]);
    const items = await withTenant(session.tenantId, (tx) =>
      listCoupons(tx, session.tenantId),
    );
    return noStoreJson({ coupons: items });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireMerchantSession(["owner", "manager"], {
      isMutation: true,
    });
    const input = couponSchema.parse(await parseJsonBody(request));
    const coupon = await withTenant(session.tenantId, (tx) =>
      createCoupon(tx, session.tenantId, input),
    );
    return noStoreJson({ coupon }, 201);
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
