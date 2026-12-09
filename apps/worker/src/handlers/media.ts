import sharp from "sharp";
import { z } from "zod";
import {
  completeOutboxEvent,
  getProductMediaForOptimization,
  markProductMediaFailed,
  markProductMediaOptimizedCas,
  type ClaimedOutboxEvent,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import {
  buildTenantStorageKey,
  MAX_MEDIA_UPLOAD_BYTES,
  StorageObjectTooLargeError,
  type StorageAdapter,
} from "@haatghor/storage";
import { getLazyStorageAdapter } from "../env";
import { logInfo, logWarn } from "../logger";
import type { WorkerMetricsRegistry } from "../metrics";
import { revalidateTenantCatalog } from "../revalidate";

// Isolate sharp memory/threads inside the dedicated haatghor-media lane.
sharp.concurrency(1);
sharp.cache(false);

const MAX_INPUT_PIXELS = 40_000_000;
const MAX_OUTPUT_WIDTH = 1200;
const WEBP_QUALITY = 80;
const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

const mediaOptimizePayloadSchema = z.object({
  mediaId: z.string().uuid(),
  rawStorageKey: z.string().min(1),
  correlationId: z.string().optional(),
});

export interface MediaOptimizeDeps {
  storage?: StorageAdapter | undefined;
  metrics?: WorkerMetricsRegistry | undefined;
  revalidate?: ((tenantId: string, correlationId?: string) => Promise<void>) | undefined;
}

async function bestEffortDelete(
  storage: StorageAdapter,
  key: string,
): Promise<void> {
  try {
    await storage.deleteObject(key);
  } catch (error: unknown) {
    logWarn("media_storage_delete_failed", {
      storageKey: key,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Processes a `media.product.optimize` outbox event:
 * 1. Inspects `product_media` inside `withTenant()` (resuming revalidate+delete if already `optimized`, or cleaning up if deleted).
 * 2. Downloads raw bytes + transcodes to WebP (`maxWidth: 1200`, `quality: 80`, EXIF stripped) strictly outside `withTenant()`.
 * 3. Uploads fresh `<uuid>.webp` key and executes a CAS swap inside `withTenant()` (`media_status = 'raw'`).
 * 4. Calls `POST /api/internal/revalidate` before deleting `rawStorageKey`.
 */
export async function processMediaOptimizeEvent(
  event: ClaimedOutboxEvent,
  deps: MediaOptimizeDeps = {},
): Promise<{ status: "completed"; outcome: "optimized" | "failed" | "noop" }> {
  const payload = mediaOptimizePayloadSchema.parse(event.payloadJson);
  const storage = deps.storage ?? getLazyStorageAdapter();
  const runRevalidate =
    deps.revalidate ??
    ((tenantId: string, correlationId?: string) =>
      revalidateTenantCatalog({ tenantId, scope: "catalog", correlationId }));

  const existing = await withTenant(event.tenantId, (tx) =>
    getProductMediaForOptimization(tx, event.tenantId, payload.mediaId),
  );

  if (!existing) {
    await bestEffortDelete(storage, payload.rawStorageKey);
    await withTenant(event.tenantId, (tx) =>
      completeOutboxEvent(tx, event.tenantId, event.id, event.leaseToken),
    );
    deps.metrics?.recordMediaTranscode("noop_deleted");
    deps.metrics?.recordOutboxProcessed(event.eventType, "noop");
    logInfo("media_optimize_noop_deleted", {
      outboxEventId: event.id,
      tenantId: event.tenantId,
      mediaId: payload.mediaId,
    });
    return { status: "completed", outcome: "noop" };
  }

  if (
    existing.mediaStatus === "optimized" &&
    existing.storageKey !== payload.rawStorageKey
  ) {
    // Resume interrupted attempt after CAS commit: revalidate first, then delete raw object.
    await runRevalidate(event.tenantId, payload.correlationId);
    await bestEffortDelete(storage, payload.rawStorageKey);
    await withTenant(event.tenantId, (tx) =>
      completeOutboxEvent(tx, event.tenantId, event.id, event.leaseToken),
    );
    deps.metrics?.recordMediaTranscode("optimized");
    deps.metrics?.recordOutboxProcessed(event.eventType, "completed");
    logInfo("media_optimize_resumed_revalidated", {
      outboxEventId: event.id,
      tenantId: event.tenantId,
      mediaId: payload.mediaId,
    });
    return { status: "completed", outcome: "optimized" };
  }

  if (
    existing.mediaStatus !== "raw" ||
    existing.storageKey !== payload.rawStorageKey
  ) {
    await withTenant(event.tenantId, (tx) =>
      completeOutboxEvent(tx, event.tenantId, event.id, event.leaseToken),
    );
    deps.metrics?.recordOutboxProcessed(event.eventType, "noop");
    return { status: "completed", outcome: "noop" };
  }

  const startedAtMs = Date.now();
  let webpBuffer: Uint8Array;
  try {
    const rawBytes = await storage.getObject(payload.rawStorageKey, {
      maxBytes: MAX_MEDIA_UPLOAD_BYTES,
    });
    if (rawBytes === null) {
      throw new Error(`Raw storage object not found: ${payload.rawStorageKey}`);
    }

    webpBuffer = await sharp(rawBytes, {
      limitInputPixels: MAX_INPUT_PIXELS,
    })
      .rotate()
      .resize({ width: MAX_OUTPUT_WIDTH, withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer();
  } catch (error: unknown) {
    const reason =
      error instanceof StorageObjectTooLargeError
        ? error.message
        : error instanceof Error
          ? error.message
          : String(error);
    await withTenant(event.tenantId, async (tx) => {
      await markProductMediaFailed(tx, event.tenantId, {
        mediaId: payload.mediaId,
        rawStorageKey: payload.rawStorageKey,
      });
      await completeOutboxEvent(tx, event.tenantId, event.id, event.leaseToken);
    });
    deps.metrics?.recordMediaTranscode("failed");
    deps.metrics?.recordOutboxProcessed(event.eventType, "completed");
    logWarn("media_optimize_permanent_failure", {
      outboxEventId: event.id,
      tenantId: event.tenantId,
      mediaId: payload.mediaId,
      reason,
    });
    return { status: "completed", outcome: "failed" };
  }

  const newKey = buildTenantStorageKey(
    event.tenantId,
    "product",
    "image/webp",
  );
  await storage.putObject({
    key: newKey,
    body: webpBuffer,
    contentType: "image/webp",
    cacheControl: IMMUTABLE_CACHE_CONTROL,
  });

  const swapped = await withTenant(event.tenantId, (tx) =>
    markProductMediaOptimizedCas(tx, event.tenantId, {
      mediaId: payload.mediaId,
      rawStorageKey: payload.rawStorageKey,
      newStorageKey: newKey,
    }),
  );

  if (!swapped) {
    // Row was deleted or mutated concurrently; clean up orphaned WebP upload.
    await bestEffortDelete(storage, newKey);
    await withTenant(event.tenantId, (tx) =>
      completeOutboxEvent(tx, event.tenantId, event.id, event.leaseToken),
    );
    deps.metrics?.recordMediaTranscode("noop_deleted");
    deps.metrics?.recordOutboxProcessed(event.eventType, "noop");
    logInfo("media_optimize_cas_noop", {
      outboxEventId: event.id,
      tenantId: event.tenantId,
      mediaId: payload.mediaId,
    });
    return { status: "completed", outcome: "noop" };
  }

  // Revalidate web catalog cache before deleting the raw key so cached pages never 404.
  await runRevalidate(event.tenantId, payload.correlationId);
  await bestEffortDelete(storage, payload.rawStorageKey);

  await withTenant(event.tenantId, (tx) =>
    completeOutboxEvent(tx, event.tenantId, event.id, event.leaseToken),
  );

  const durationSeconds = (Date.now() - startedAtMs) / 1000;
  deps.metrics?.observeMediaTranscodeDurationSeconds(durationSeconds);
  deps.metrics?.recordMediaTranscode("optimized");
  deps.metrics?.recordOutboxProcessed(event.eventType, "completed");

  logInfo("media_optimize_completed", {
    outboxEventId: event.id,
    tenantId: event.tenantId,
    mediaId: payload.mediaId,
    newStorageKey: newKey,
    durationSeconds,
  });

  return { status: "completed", outcome: "optimized" };
}
