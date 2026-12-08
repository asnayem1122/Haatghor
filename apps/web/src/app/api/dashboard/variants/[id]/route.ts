import type { NextRequest } from "next/server";
import { z } from "zod";
import { deleteVariant, updateVariant } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { paisaSchema, variantOptionsSchema } from "@haatghor/shared";
import { invalidateTenantCache } from "@/lib/cache-invalidation";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

const updateVariantSchema = z.object({
  sku: z.string().trim().min(1).max(64).optional(),
  title: z.string().trim().min(1).max(120).optional(),
  optionsJson: variantOptionsSchema.optional(),
  pricePaisa: paisaSchema.optional(),
  compareAtPaisa: paisaSchema.nullable().optional(),
  stockQty: z.number().int().min(0).optional(),
});

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireMerchantSession(["owner", "manager"], {
      isMutation: true,
    });
    const { id } = await context.params;
    const input = updateVariantSchema.parse(await parseJsonBody(request));
    const variant = await withTenant(session.tenantId, (tx) =>
      updateVariant(tx, session.tenantId, id, input),
    );
    if (!variant) {
      return noStoreJson({ error: "Variant not found." }, 404);
    }
    invalidateTenantCache(session.tenantId, ["catalog"]);
    return noStoreJson({ variant });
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
      deleteVariant(tx, session.tenantId, id),
    );
    if (!deleted) {
      return noStoreJson({ error: "Variant not found." }, 404);
    }
    invalidateTenantCache(session.tenantId, ["catalog"]);
    return noStoreJson({ deleted: true });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
