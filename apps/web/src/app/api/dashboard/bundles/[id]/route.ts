import type { NextRequest } from "next/server";
import { z } from "zod";
import { deleteVolumeBundle, updateVolumeBundle } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { DISCOUNT_TYPES } from "@haatghor/shared";
import { invalidateTenantCache } from "@/lib/cache-invalidation";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

const updateBundleSchema = z.object({
  minQty: z.number().int().min(2).optional(),
  discountType: z.enum(DISCOUNT_TYPES).optional(),
  discountValue: z.number().int().positive().optional(),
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
    const input = updateBundleSchema.parse(await parseJsonBody(request));
    const bundle = await withTenant(session.tenantId, (tx) =>
      updateVolumeBundle(tx, session.tenantId, id, input),
    );
    if (!bundle) {
      return noStoreJson({ error: "Volume bundle not found." }, 404);
    }
    invalidateTenantCache(session.tenantId, ["catalog"]);
    return noStoreJson({ bundle });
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
      deleteVolumeBundle(tx, session.tenantId, id),
    );
    if (!deleted) {
      return noStoreJson({ error: "Volume bundle not found." }, 404);
    }
    invalidateTenantCache(session.tenantId, ["catalog"]);
    return noStoreJson({ deleted: true });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
