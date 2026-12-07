import type { NextRequest } from "next/server";
import { createVariant } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { createVariantSchema } from "@haatghor/shared";
import { invalidateTenantCache } from "@/lib/cache-invalidation";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireMerchantSession(["owner", "manager"], {
      isMutation: true,
    });
    const { id: productId } = await context.params;
    const input = createVariantSchema.parse(await parseJsonBody(request));
    const variant = await withTenant(session.tenantId, (tx) =>
      createVariant(tx, session.tenantId, productId, input),
    );
    invalidateTenantCache(session.tenantId, ["catalog"]);
    return noStoreJson({ variant }, 201);
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
