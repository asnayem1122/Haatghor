import type { NextRequest } from "next/server";
import { z } from "zod";
import { dispatchOrderToCourier } from "@/lib/courier-dispatch";
import { handleDashboardError, noStoreJson } from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

const uuidSchema = z.string().uuid();

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ orderId: string }> },
) {
  try {
    const session = await requireMerchantSession(["owner", "manager"], {
      isMutation: true,
    });
    const { orderId } = await context.params;
    const validOrderId = uuidSchema.parse(orderId);

    const result = await dispatchOrderToCourier({
      tenantId: session.tenantId,
      orderId: validOrderId,
      actorUserId: session.userId,
    });

    return noStoreJson(result);
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
