import type { NextRequest } from "next/server";
import { deleteProductMedia } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { createS3StorageAdapterFromEnv } from "@haatghor/storage";
import { invalidateTenantCache } from "@/lib/cache-invalidation";
import { handleDashboardError, noStoreJson } from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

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
      deleteProductMedia(tx, session.tenantId, id),
    );
    if (!deleted) {
      return noStoreJson({ error: "Media record not found." }, 404);
    }

    const storage = createS3StorageAdapterFromEnv();
    await storage.deleteObject(deleted.storageKey).catch((err: unknown) => {
      console.warn(
        JSON.stringify({
          level: "warn",
          component: "media_delete",
          event: "s3_delete_failed",
          key: deleted.storageKey,
          message: err instanceof Error ? err.message : String(err),
        }),
      );
    });

    invalidateTenantCache(session.tenantId, ["catalog"]);
    return noStoreJson({ deleted: true });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
