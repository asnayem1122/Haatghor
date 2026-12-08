import type { NextRequest } from "next/server";
import {
  listTenantPaymentConfigsForDashboard,
  upsertTenantPaymentConfig,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { paymentConfigUpsertSchema } from "@haatghor/shared";
import { invalidateTenantCache } from "@/lib/cache-invalidation";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

export async function GET() {
  try {
    const session = await requireMerchantSession(["owner", "manager"]);
    const configs = await withTenant(session.tenantId, (tx) =>
      listTenantPaymentConfigsForDashboard(tx, session.tenantId),
    );
    return noStoreJson({ configs });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const session = await requireMerchantSession(["owner"], {
      isMutation: true,
    });
    const input = paymentConfigUpsertSchema.parse(await parseJsonBody(request));
    const config = await withTenant(session.tenantId, (tx) =>
      upsertTenantPaymentConfig(tx, session.tenantId, input),
    );
    invalidateTenantCache(session.tenantId, ["payment"]);
    return noStoreJson({ config });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
