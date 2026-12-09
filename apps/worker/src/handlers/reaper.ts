import {
  expireByogReservation,
  findExpiredByogReservations,
} from "@haatghor/db/service";
import { logError, logInfo } from "../logger";

import type { WorkerMetricsRegistry } from "../metrics";

export const REAPER_QUEUE_NAME = "haatghor-reaper";
export const REAPER_SCHEDULER_ID = "reap-expired-byog-reservations";
export const REAPER_INTERVAL_MS = Math.max(
  1000,
  Number.parseInt(process.env.WORKER_REAPER_INTERVAL_MS ?? "60000", 10) ||
    60_000,
);
export const REAPER_BATCH_LIMIT = 50;

/**
 * Discovers expired unpaid BYOG reservations via `find_expired_byog_reservations`
 * and cancels + restocks each one inside an error-isolated `withTenant(tenantId)`.
 */
export async function runReservationReaperTick(
  limit: number = REAPER_BATCH_LIMIT,
  metrics?: WorkerMetricsRegistry,
): Promise<{ scanned: number; expired: number; failed: number }> {
  const candidates = await findExpiredByogReservations(limit);
  let expired = 0;
  let failed = 0;

  for (const candidate of candidates) {
    try {
      const result = await expireByogReservation(
        candidate.tenantId,
        candidate.orderId,
      );
      if (result.expired) {
        expired += 1;
      }
    } catch (error: unknown) {
      failed += 1;
      logError("reaper_order_failed", {
        tenantId: candidate.tenantId,
        orderId: candidate.orderId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  metrics?.recordReaperExpired(expired);

  if (candidates.length > 0) {
    logInfo("reaper_tick_completed", {
      scanned: candidates.length,
      expired,
      failed,
    });
  }

  return {
    scanned: candidates.length,
    expired,
    failed,
  };
}
