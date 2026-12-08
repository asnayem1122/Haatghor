import type { NextRequest } from "next/server";
import { z } from "zod";
import { transitionMerchantOrder } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { AppError, orderTransitionRequestSchema } from "@haatghor/shared";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

const uuidSchema = z.string().uuid();

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ orderId: string }> },
) {
  try {
    const session = await requireMerchantSession(
      ["owner", "manager", "packer"],
      { isMutation: true },
    );
    const { orderId } = await context.params;
    const validOrderId = uuidSchema.parse(orderId);
    const parsed = orderTransitionRequestSchema.parse(
      await parseJsonBody(request),
    );

    if (session.role === "packer" && parsed.action !== "pack") {
      throw new AppError(
        "FORBIDDEN",
        "Packer role is limited to marking confirmed orders as packed.",
        403,
      );
    }

    const result = await withTenant(session.tenantId, (tx) =>
      transitionMerchantOrder(tx, session.tenantId, validOrderId, {
        action: parsed.action,
        role: session.role,
        actorUserId: session.userId,
        reason: parsed.reason,
      }),
    );

    return noStoreJson({
      order: result.order,
      event: result.event,
      restockedItems: result.restockedItems,
      skippedDeletedItems: result.skippedDeletedItems,
    });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
