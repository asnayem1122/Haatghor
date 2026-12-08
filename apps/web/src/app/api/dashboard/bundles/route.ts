import type { NextRequest } from "next/server";
import { createVolumeBundle } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { volumeBundleSchema } from "@haatghor/shared";
import { invalidateTenantCache } from "@/lib/cache-invalidation";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

export async function POST(request: NextRequest) {
  try {
    const session = await requireMerchantSession(["owner", "manager"], {
      isMutation: true,
    });
    const input = volumeBundleSchema.parse(await parseJsonBody(request));
    const bundle = await withTenant(session.tenantId, (tx) =>
      createVolumeBundle(tx, session.tenantId, input),
    );
    invalidateTenantCache(session.tenantId, ["catalog"]);
    return noStoreJson({ bundle }, 201);
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
