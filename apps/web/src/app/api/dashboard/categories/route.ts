import type { NextRequest } from "next/server";
import { createCategory, listCategories } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { createCategorySchema } from "@haatghor/shared";
import { invalidateTenantCache } from "@/lib/cache-invalidation";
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
      listCategories(tx, session.tenantId),
    );
    return noStoreJson({ categories: items });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireMerchantSession(["owner", "manager"], {
      isMutation: true,
    });
    const input = createCategorySchema.parse(await parseJsonBody(request));
    const category = await withTenant(session.tenantId, (tx) =>
      createCategory(tx, session.tenantId, input),
    );
    invalidateTenantCache(session.tenantId, ["catalog"]);
    return noStoreJson({ category }, 201);
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
