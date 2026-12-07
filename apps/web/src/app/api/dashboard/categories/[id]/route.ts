import type { NextRequest } from "next/server";
import { deleteCategory, updateCategory } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { updateCategorySchema } from "@haatghor/shared";
import { invalidateTenantCache } from "@/lib/cache-invalidation";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireMerchantSession(["owner", "manager"], {
      isMutation: true,
    });
    const { id } = await context.params;
    const input = updateCategorySchema.parse(await parseJsonBody(request));
    const category = await withTenant(session.tenantId, (tx) =>
      updateCategory(tx, session.tenantId, id, input),
    );
    if (!category) {
      return noStoreJson({ error: "Category not found." }, 404);
    }
    invalidateTenantCache(session.tenantId, ["catalog"]);
    return noStoreJson({ category });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireMerchantSession(["owner", "manager"], {
      isMutation: true,
    });
    const { id } = await context.params;
    const deleted = await withTenant(session.tenantId, (tx) =>
      deleteCategory(tx, session.tenantId, id),
    );
    if (!deleted) {
      return noStoreJson({ error: "Category not found." }, 404);
    }
    invalidateTenantCache(session.tenantId, ["catalog"]);
    return noStoreJson({ deleted: true });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
