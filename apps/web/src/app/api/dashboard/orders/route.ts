import type { NextRequest } from "next/server";
import { listMerchantOrders } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { orderFilterQuerySchema } from "@haatghor/shared";
import { handleDashboardError, noStoreJson } from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

export async function GET(request: NextRequest) {
  try {
    const session = await requireMerchantSession(["owner", "manager", "packer"]);
    const params = request.nextUrl.searchParams;
    const rawQuery = {
      orderStatus: params.get("orderStatus") || undefined,
      paymentStatus: params.get("paymentStatus") || undefined,
      paymentMethod: params.get("paymentMethod") || undefined,
      latePaymentOnly: params.get("latePaymentOnly") || undefined,
      q: params.get("q") ?? undefined,
      limit: params.get("limit") ?? undefined,
      cursor: params.get("cursor") || undefined,
    };
    const parsedQuery = orderFilterQuerySchema.parse(rawQuery);
    const result = await withTenant(session.tenantId, (tx) =>
      listMerchantOrders(tx, session.tenantId, parsedQuery),
    );
    return noStoreJson(result);
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
