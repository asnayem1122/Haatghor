import { pruneOldOutboxEvents } from "@haatghor/db/service";
import { logInfo } from "../logger";
import type { WorkerMetricsRegistry } from "../metrics";

export const RETENTION_SCHEDULER_ID = "prune-old-outbox-events";
export const RETENTION_BATCH_LIMIT = 1000;
export const RETENTION_MAX_BATCHES_PER_TICK = 20;

export interface OutboxRetentionTickOptions {
  completedDays?: number | undefined;
  deadLetterDays?: number | undefined;
  batchLimit?: number | undefined;
  maxBatches?: number | undefined;
  metrics?: WorkerMetricsRegistry | undefined;
}

/**
 * Prunes aged `completed` (`>= 7` days) and `dead_letter` (`>= 30` days) outbox
 * rows via the `haatghor_migrator`-owned `prune_old_outbox_events` RPC in
 * bounded batches (`<= 1000` rows/call) to stay under `haatghor_app`'s `5000ms` timeout.
 */
export async function runOutboxRetentionTick(
  options: OutboxRetentionTickOptions = {},
): Promise<{
  batches: number;
  completedDeleted: number;
  deadLetterDeleted: number;
}> {
  const completedDays = Math.max(7, options.completedDays ?? 7);
  const deadLetterDays = Math.max(30, options.deadLetterDays ?? 30);
  const batchLimit = Math.min(
    Math.max(1, options.batchLimit ?? RETENTION_BATCH_LIMIT),
    5000,
  );
  const maxBatches = Math.max(
    1,
    options.maxBatches ?? RETENTION_MAX_BATCHES_PER_TICK,
  );

  let batches = 0;
  let totalCompleted = 0;
  let totalDeadLetter = 0;

  while (batches < maxBatches) {
    const res = await pruneOldOutboxEvents(
      completedDays,
      deadLetterDays,
      batchLimit,
    );
    batches += 1;
    totalCompleted += res.completedDeleted;
    totalDeadLetter += res.deadLetterDeleted;

    if (res.completedDeleted + res.deadLetterDeleted < batchLimit) {
      break;
    }
  }

  options.metrics?.recordOutboxPruned("completed", totalCompleted);
  options.metrics?.recordOutboxPruned("dead_letter", totalDeadLetter);

  if (totalCompleted > 0 || totalDeadLetter > 0) {
    logInfo("outbox_retention_pruned", {
      batches,
      completedDeleted: totalCompleted,
      deadLetterDeleted: totalDeadLetter,
      completedDays,
      deadLetterDays,
    });
  }

  return {
    batches,
    completedDeleted: totalCompleted,
    deadLetterDeleted: totalDeadLetter,
  };
}
