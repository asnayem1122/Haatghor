import type { Queue } from "bullmq";
import type { ClaimedOutboxEvent } from "@haatghor/db/service";

export type OutboxOutcomeLabel =
  | "completed"
  | "retried"
  | "dead_letter"
  | "disabled"
  | "noop";

export type MediaTranscodeOutcomeLabel = "optimized" | "failed" | "noop_deleted";

const MEDIA_TRANSCODE_BUCKETS = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30] as const;

function escapeLabelValue(value: string): string {
  return value.replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll('"', '\\"');
}

export interface MetricsRenderQueues {
  outboxQueue?: Queue<ClaimedOutboxEvent> | undefined;
  mediaQueue?: Queue<ClaimedOutboxEvent> | undefined;
}

export class WorkerMetricsRegistry {
  private readonly outboxProcessed = new Map<string, number>();
  private readonly mediaTranscodeCounts = new Map<MediaTranscodeOutcomeLabel, number>();
  private readonly outboxPruned = new Map<"completed" | "dead_letter", number>();
  private readonly mediaDurationBucketCounts = new Array<number>(
    MEDIA_TRANSCODE_BUCKETS.length + 1,
  ).fill(0);
  private mediaDurationSumSeconds = 0;
  private mediaDurationTotalCount = 0;
  private reaperExpiredTotal = 0;

  recordOutboxProcessed(eventType: string, outcome: OutboxOutcomeLabel): void {
    const key = `${eventType}\u0000${outcome}`;
    this.outboxProcessed.set(key, (this.outboxProcessed.get(key) ?? 0) + 1);
  }

  recordMediaTranscode(outcome: MediaTranscodeOutcomeLabel): void {
    this.mediaTranscodeCounts.set(
      outcome,
      (this.mediaTranscodeCounts.get(outcome) ?? 0) + 1,
    );
  }

  observeMediaTranscodeDurationSeconds(seconds: number): void {
    const safeSeconds = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
    this.mediaDurationSumSeconds += safeSeconds;
    this.mediaDurationTotalCount += 1;
    for (let idx = 0; idx < MEDIA_TRANSCODE_BUCKETS.length; idx += 1) {
      const bound = MEDIA_TRANSCODE_BUCKETS[idx];
      if (bound !== undefined && safeSeconds <= bound) {
        this.mediaDurationBucketCounts[idx] =
          (this.mediaDurationBucketCounts[idx] ?? 0) + 1;
      }
    }
    const infIdx = MEDIA_TRANSCODE_BUCKETS.length;
    this.mediaDurationBucketCounts[infIdx] =
      (this.mediaDurationBucketCounts[infIdx] ?? 0) + 1;
  }

  recordReaperExpired(count: number): void {
    if (count > 0) {
      this.reaperExpiredTotal += count;
    }
  }

  recordOutboxPruned(
    status: "completed" | "dead_letter",
    count: number,
  ): void {
    if (count > 0) {
      this.outboxPruned.set(status, (this.outboxPruned.get(status) ?? 0) + count);
    }
  }

  async renderPrometheusMetrics(
    queues: MetricsRenderQueues = {},
  ): Promise<string> {
    const lines: string[] = [];

    lines.push(
      "# HELP haatghor_bullmq_jobs Current BullMQ wait and active job counts.",
      "# TYPE haatghor_bullmq_jobs gauge",
    );
    const queueEntries: Array<
      ["outbox" | "media", Queue<ClaimedOutboxEvent> | undefined]
    > = [
      ["outbox", queues.outboxQueue],
      ["media", queues.mediaQueue],
    ];
    for (const [queueLabel, queue] of queueEntries) {
      if (!queue) {
        lines.push(
          `haatghor_bullmq_jobs{queue="${queueLabel}",state="wait"} 0`,
          `haatghor_bullmq_jobs{queue="${queueLabel}",state="active"} 0`,
        );
        continue;
      }
      const counts = await queue.getJobCounts("wait", "active");
      lines.push(
        `haatghor_bullmq_jobs{queue="${queueLabel}",state="wait"} ${String(counts.wait ?? 0)}`,
        `haatghor_bullmq_jobs{queue="${queueLabel}",state="active"} ${String(counts.active ?? 0)}`,
      );
    }

    lines.push(
      "# HELP haatghor_outbox_processed_total Outbox events processed by event_type and outcome.",
      "# TYPE haatghor_outbox_processed_total counter",
    );
    if (this.outboxProcessed.size === 0) {
      lines.push(
        'haatghor_outbox_processed_total{event_type="none",outcome="completed"} 0',
      );
    } else {
      for (const [composite, count] of this.outboxProcessed.entries()) {
        const [eventType = "", outcome = ""] = composite.split("\u0000");
        lines.push(
          `haatghor_outbox_processed_total{event_type="${escapeLabelValue(eventType)}",outcome="${escapeLabelValue(outcome)}"} ${String(count)}`,
        );
      }
    }

    lines.push(
      "# HELP haatghor_media_transcode_duration_seconds Media WebP transcode latency in seconds.",
      "# TYPE haatghor_media_transcode_duration_seconds histogram",
    );
    for (let idx = 0; idx < MEDIA_TRANSCODE_BUCKETS.length; idx += 1) {
      const bound = MEDIA_TRANSCODE_BUCKETS[idx];
      const count = this.mediaDurationBucketCounts[idx] ?? 0;
      lines.push(
        `haatghor_media_transcode_duration_seconds_bucket{le="${String(bound)}"} ${String(count)}`,
      );
    }
    const infCount =
      this.mediaDurationBucketCounts[MEDIA_TRANSCODE_BUCKETS.length] ?? 0;
    lines.push(
      `haatghor_media_transcode_duration_seconds_bucket{le="+Inf"} ${String(infCount)}`,
      `haatghor_media_transcode_duration_seconds_sum ${String(this.mediaDurationSumSeconds)}`,
      `haatghor_media_transcode_duration_seconds_count ${String(this.mediaDurationTotalCount)}`,
    );

    lines.push(
      "# HELP haatghor_media_transcode_total Media optimization outcomes.",
      "# TYPE haatghor_media_transcode_total counter",
    );
    const mediaOutcomes: MediaTranscodeOutcomeLabel[] = [
      "optimized",
      "failed",
      "noop_deleted",
    ];
    for (const outcome of mediaOutcomes) {
      lines.push(
        `haatghor_media_transcode_total{outcome="${outcome}"} ${String(this.mediaTranscodeCounts.get(outcome) ?? 0)}`,
      );
    }

    lines.push(
      "# HELP haatghor_reaper_expired_total Expired unpaid BYOG reservations reaped.",
      "# TYPE haatghor_reaper_expired_total counter",
      `haatghor_reaper_expired_total ${String(this.reaperExpiredTotal)}`,
    );

    lines.push(
      "# HELP haatghor_outbox_pruned_total Aged outbox events pruned by status.",
      "# TYPE haatghor_outbox_pruned_total counter",
      `haatghor_outbox_pruned_total{status="completed"} ${String(this.outboxPruned.get("completed") ?? 0)}`,
      `haatghor_outbox_pruned_total{status="dead_letter"} ${String(this.outboxPruned.get("dead_letter") ?? 0)}`,
    );

    return `${lines.join("\n")}\n`;
  }
}

export function createWorkerMetricsRegistry(): WorkerMetricsRegistry {
  return new WorkerMetricsRegistry();
}
