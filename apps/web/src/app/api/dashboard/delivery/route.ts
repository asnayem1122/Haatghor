import type { NextRequest } from "next/server";
import { z } from "zod";
import { listDeliveryRules, upsertDeliveryRule } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { deliveryRuleInputSchema } from "@haatghor/shared";
import { invalidateTenantCache } from "@/lib/cache-invalidation";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

const putDeliverySchema = z.object({
  rules: z.array(deliveryRuleInputSchema).min(1).max(3),
});

export async function GET() {
  try {
    const session = await requireMerchantSession(["owner", "manager", "packer"]);
    const rules = await withTenant(session.tenantId, (tx) =>
      listDeliveryRules(tx, session.tenantId),
    );
    return noStoreJson({ rules });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const session = await requireMerchantSession(["owner", "manager"], {
      isMutation: true,
    });
    const rawBody = await parseJsonBody(request);
    const { rules } = putDeliverySchema.parse(rawBody);

    const updated = await withTenant(session.tenantId, async (tx) => {
      const results = [];
      for (const rule of rules) {
        results.push(await upsertDeliveryRule(tx, session.tenantId, rule));
      }
      return results;
    });

    invalidateTenantCache(session.tenantId, ["delivery"]);
    return noStoreJson({ rules: updated });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
