import type { NextRequest } from "next/server";
import { z } from "zod";
import { getMerchantOrderDetail } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { handleDashboardError, noStoreJson } from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

const uuidSchema = z.string().uuid();

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ orderId: string }> },
) {
  try {
    const session = await requireMerchantSession(["owner", "manager", "packer"]);
    const { orderId } = await context.params;
    const validOrderId = uuidSchema.parse(orderId);
    const detail = await withTenant(session.tenantId, (tx) =>
      getMerchantOrderDetail(tx, session.tenantId, validOrderId),
    );
    if (!detail) {
      return noStoreJson({ error: "Order not found.", code: "NOT_FOUND" }, 404);
    }
    return noStoreJson({ detail });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
