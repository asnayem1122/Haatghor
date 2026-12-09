import type { NextRequest } from "next/server";
import {
  createProductMedia,
  enqueueOutboxEvent,
  updateTenantProfile,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import {
  buildMediaOptimizeDedupeKey,
  mediaConfirmSchema,
} from "@haatghor/shared";
import {
  createS3StorageAdapterFromEnv,
  isValidTenantStorageKey,
  MAGIC_BYTE_PROBE_END,
  MAX_MEDIA_UPLOAD_BYTES,
  verifyImageMagicBytes,
} from "@haatghor/storage";
import { invalidateTenantCache } from "@/lib/cache-invalidation";
import {
  extractPgErrorCode,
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
    const input = mediaConfirmSchema.parse(await parseJsonBody(request));

    if (
      !isValidTenantStorageKey(
        input.storageKey,
        session.tenantId,
        input.purpose,
      )
    ) {
      return noStoreJson(
        { error: "Storage key does not belong to the active tenant." },
        403,
      );
    }

    const storage = createS3StorageAdapterFromEnv();
    const head = await storage.headObject(input.storageKey);
    if (!head) {
      return noStoreJson({ error: "Uploaded object not found." }, 404);
    }

    if (
      head.contentLength <= 0 ||
      head.contentLength > MAX_MEDIA_UPLOAD_BYTES
    ) {
      await storage.deleteObject(input.storageKey).catch(() => undefined);
      return noStoreJson(
        { error: "Uploaded object exceeds the 5 MB limit." },
        400,
      );
    }

    const probeBytes = await storage.getObjectRange(
      input.storageKey,
      0,
      MAGIC_BYTE_PROBE_END,
    );
    const verified = verifyImageMagicBytes(probeBytes, input.expectedMime);
    if (!verified.ok) {
      await storage.deleteObject(input.storageKey).catch(() => undefined);
      return noStoreJson(
        { error: "Uploaded file magic bytes do not match allowed image format." },
        400,
      );
    }

    if (input.purpose === "logo") {
      const updated = await withTenant(session.tenantId, (tx) =>
        updateTenantProfile(tx, session.tenantId, {
          logoKey: input.storageKey,
        }),
      );
      if (!updated) {
        await storage.deleteObject(input.storageKey).catch(() => undefined);
        return noStoreJson({ error: "Store profile not found." }, 404);
      }

      if (updated.previousLogoKey) {
        await storage
          .deleteObject(updated.previousLogoKey)
          .catch(() => undefined);
      }

      invalidateTenantCache(session.tenantId, ["profile"]);
      return noStoreJson({
        profile: updated.profile,
        publicUrl: storage.getPublicUrl(input.storageKey),
      });
    }

    try {
      const media = await withTenant(session.tenantId, async (tx) => {
        const created = await createProductMedia(tx, session.tenantId, {
          productId: input.productId,
          variantId: input.variantId,
          storageKey: input.storageKey,
          altText: input.altText,
          sortOrder: input.sortOrder,
        });
        if (!created) {
          return null;
        }

        await enqueueOutboxEvent(tx, session.tenantId, {
          eventType: "media.product.optimize",
          dedupeKey: buildMediaOptimizeDedupeKey(created.id),
          payload: {
            mediaId: created.id,
            rawStorageKey: created.storageKey,
          },
        });
        return created;
      });

      if (!media) {
        await storage.deleteObject(input.storageKey).catch(() => undefined);
        return noStoreJson({ error: "Target product not found." }, 404);
      }

      invalidateTenantCache(session.tenantId, ["catalog"]);
      return noStoreJson(
        {
          media,
          publicUrl: storage.getPublicUrl(media.storageKey),
        },
        201,
      );
    } catch (dbError: unknown) {
      const pgCode = extractPgErrorCode(dbError);
      if (pgCode === "23505") {
        // Duplicate storage_key replay: keep the already-confirmed S3 object.
        return noStoreJson(
          { error: "Media key has already been confirmed." },
          409,
        );
      }
      if (pgCode === "23503") {
        await storage.deleteObject(input.storageKey).catch(() => undefined);
        return noStoreJson(
          { error: "Target variant does not belong to this product." },
          400,
        );
      }
      throw dbError;
    }
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
