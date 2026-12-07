import type { NextRequest } from "next/server";
import {
  deleteProduct,
  getProductById,
  listMediaByProduct,
  listVariantsByProduct,
  listVolumeBundlesByProduct,
  updateProduct,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { updateProductSchema } from "@haatghor/shared";
import { createS3StorageAdapterFromEnv } from "@haatghor/storage";
import { invalidateTenantCache } from "@/lib/cache-invalidation";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireMerchantSession(["owner", "manager", "packer"]);
    const { id } = await context.params;
    const data = await withTenant(session.tenantId, async (tx) => {
      const product = await getProductById(tx, session.tenantId, id);
      if (!product) {
        return null;
      }
      const [variants, media, bundles] = await Promise.all([
        listVariantsByProduct(tx, session.tenantId, id),
        listMediaByProduct(tx, session.tenantId, id),
        listVolumeBundlesByProduct(tx, session.tenantId, id),
      ]);
      return { product, variants, media, bundles };
    });

    if (!data) {
      return noStoreJson({ error: "Product not found." }, 404);
    }
    return noStoreJson(data);
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireMerchantSession(["owner", "manager"], {
      isMutation: true,
    });
    const { id } = await context.params;
    const input = updateProductSchema.parse(await parseJsonBody(request));
    const product = await withTenant(session.tenantId, (tx) =>
      updateProduct(tx, session.tenantId, id, input),
    );
    if (!product) {
      return noStoreJson({ error: "Product not found." }, 404);
    }
    invalidateTenantCache(session.tenantId, ["catalog"]);
    return noStoreJson({ product });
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
    const result = await withTenant(session.tenantId, (tx) =>
      deleteProduct(tx, session.tenantId, id),
    );
    if (!result.deleted) {
      return noStoreJson({ error: "Product not found." }, 404);
    }

    if (result.deletedStorageKeys.length > 0) {
      const storage = createS3StorageAdapterFromEnv();
      await Promise.all(
        result.deletedStorageKeys.map((key) =>
          storage.deleteObject(key).catch((err: unknown) => {
            console.warn(
              JSON.stringify({
                level: "warn",
                component: "products_delete",
                event: "child_media_cleanup_failed",
                key,
                message: err instanceof Error ? err.message : String(err),
              }),
            );
          }),
        ),
      );
    }

    invalidateTenantCache(session.tenantId, ["catalog"]);
    return noStoreJson({ deleted: true });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
