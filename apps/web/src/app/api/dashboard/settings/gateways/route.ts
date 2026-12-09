import type { NextRequest } from "next/server";
import {
  getTenantGatewayConfigMasked,
  upsertTenantGatewayConfig,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { gatewayConfigUpsertSchema } from "@haatghor/shared";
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
    const config = await withTenant(session.tenantId, (tx) =>
      getTenantGatewayConfigMasked(tx, session.tenantId, "sslcommerz"),
    );
    return noStoreJson({ config });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const session = await requireMerchantSession(["owner"], {
      isMutation: true,
    });
    const input = gatewayConfigUpsertSchema.parse(await parseJsonBody(request));
    const config = await withTenant(session.tenantId, (tx) =>
      upsertTenantGatewayConfig(tx, session.tenantId, input),
    );
    invalidateTenantCache(session.tenantId, ["payment"]);
    return noStoreJson({ config });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
