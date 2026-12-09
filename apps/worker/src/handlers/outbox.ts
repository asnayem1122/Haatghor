import type { Queue } from "bullmq";
import type { Redis } from "ioredis";
import { z } from "zod";
import {
  applySslCommerzValidation,
  claimPendingOutboxEventsByTypes,
  completeOutboxEvent,
  getOrderForByogReturnOrIpn,
  rescheduleOrDeadLetterOutboxEvent,
  type ClaimedOutboxEvent,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import {
  NotificationError,
  type EmailAdapter,
  type SmsAdapter,
} from "@haatghor/notifications";
import { SslCommerzAdapter } from "@haatghor/payments";
import {
  buildHostCacheKey,
  OUTBOX_MEDIA_EVENT_TYPES,
  OUTBOX_STANDARD_EVENT_TYPES,
} from "@haatghor/shared";
import type { StorageAdapter } from "@haatghor/storage";
import type { WorkerRuntimeEnv } from "../env";
import { logError, logInfo, logWarn } from "../logger";
import type { WorkerMetricsRegistry } from "../metrics";
import { processMediaOptimizeEvent } from "./media";
import {
  processLatePaymentEmailNotification,
  processOrderSmsNotification,
  processStaffInviteEmailNotification,
} from "./notifications";

export const OUTBOX_QUEUE_NAME = "haatghor-outbox";
export const OUTBOX_MEDIA_QUEUE_NAME = "haatghor-media";
export const OUTBOX_MAX_CONCURRENCY = 5;
export const OUTBOX_MEDIA_MAX_CONCURRENCY = 2;
export const OUTBOX_LEASE_SECONDS = 60;
export const OUTBOX_MEDIA_LEASE_SECONDS = 120;
export const OUTBOX_POLL_INTERVAL_MS = Math.max(
  250,
  Number.parseInt(process.env.WORKER_OUTBOX_POLL_INTERVAL_MS ?? "5000", 10) ||
    5000,
);

const hostInvalidatePayloadSchema = z.object({
  hostname: z.string().min(1),
  reason: z.enum(["verified", "deleted"]).optional(),
});

const sslcommerzReconcilePayloadSchema = z.object({
  orderId: z.string().uuid(),
  gatewayTranId: z.string().min(1),
  valId: z.string().min(1),
});

export interface OutboxHandlerDeps {
  cacheRedis: Redis;
  env?: WorkerRuntimeEnv | undefined;
  sslCommerzAdapter?: SslCommerzAdapter | undefined;
  storageAdapter?: StorageAdapter | undefined;
  smsAdapter?: SmsAdapter | undefined;
  emailAdapter?: EmailAdapter | undefined;
  metrics?: WorkerMetricsRegistry | undefined;
  revalidate?: ((tenantId: string, correlationId?: string) => Promise<void>) | undefined;
}

/**
 * Executes a single claimed outbox event with network/Valkey/S3 I/O strictly
 * outside `withTenant()` and lease-fenced PostgreSQL completion/retry/DLQ inside `withTenant()`.
 */
export async function executeClaimedOutboxEvent(
  event: ClaimedOutboxEvent,
  deps: OutboxHandlerDeps,
): Promise<{ status: "completed" | "rescheduled_or_dlq" }> {
  const adapter = deps.sslCommerzAdapter ?? new SslCommerzAdapter();

  try {
    switch (event.eventType) {
      case "domain.host_cache.invalidate": {
        const payload = hostInvalidatePayloadSchema.parse(event.payloadJson);
        const cacheKey = buildHostCacheKey(payload.hostname);
        await deps.cacheRedis.del(cacheKey);

        const completed = await withTenant(event.tenantId, (tx) =>
          completeOutboxEvent(tx, event.tenantId, event.id, event.leaseToken),
        );
        deps.metrics?.recordOutboxProcessed(event.eventType, "completed");
        logInfo("outbox_host_cache_invalidated", {
          outboxEventId: event.id,
          tenantId: event.tenantId,
          hostname: payload.hostname,
          completed,
        });
        return { status: "completed" };
      }

      case "payment.sslcommerz.reconcile": {
        const payload = sslcommerzReconcilePayloadSchema.parse(
          event.payloadJson,
        );

        const context = await withTenant(event.tenantId, (tx) =>
          getOrderForByogReturnOrIpn(
            tx,
            event.tenantId,
            payload.gatewayTranId,
          ),
        );

        if (!context.order || !context.gatewayConfig) {
          throw new Error(
            `Missing order or SSLCommerz gateway config for tran_id=${payload.gatewayTranId}.`,
          );
        }

        const validated = await adapter.validateTransaction(
          {
            storeId: context.gatewayConfig.storeId,
            storePasswd: context.gatewayConfig.storePasswd,
            isSandbox: context.gatewayConfig.isSandbox,
          },
          payload.valId,
        );

        if (!validated.valid) {
          throw new Error(
            `SSLCommerz validation returned non-valid status "${validated.status}".`,
          );
        }

        if (validated.tranId && validated.tranId !== payload.gatewayTranId) {
          throw new Error(
            `SSLCommerz validation tran_id mismatch: expected ${payload.gatewayTranId}, got ${validated.tranId}.`,
          );
        }

        const settled = await withTenant(event.tenantId, (tx) =>
          applySslCommerzValidation(tx, event.tenantId, {
            orderId: payload.orderId,
            gatewayTranId: payload.gatewayTranId,
            valId: validated.valId || payload.valId,
            validatedAmountPaisa: validated.amountPaisa,
            currency: validated.currency,
            validationStatus: validated.status,
            actorType: "system",
            outboxCompletion: {
              outboxEventId: event.id,
              leaseToken: event.leaseToken,
            },
            rawMetadata: {
              source: "worker_outbox_reconcile",
              bankTranId: validated.bankTranId,
              cardType: validated.cardType,
            },
          }),
        );

        deps.metrics?.recordOutboxProcessed(event.eventType, "completed");
        logInfo("outbox_sslcommerz_reconciled", {
          outboxEventId: event.id,
          tenantId: event.tenantId,
          orderId: payload.orderId,
          outcome: settled.outcome,
        });
        return { status: "completed" };
      }

      case "media.product.optimize": {
        await processMediaOptimizeEvent(event, {
          storage: deps.storageAdapter,
          metrics: deps.metrics,
          revalidate: deps.revalidate,
        });
        return { status: "completed" };
      }

      case "notification.order.placed":
      case "notification.order.payment_verified":
      case "notification.order.payment_rejected":
      case "notification.order.shipped": {
        await processOrderSmsNotification(event, event.eventType, {
          env: deps.env,
          smsAdapter: deps.smsAdapter,
          metrics: deps.metrics,
        });
        return { status: "completed" };
      }

      case "notification.order.late_payment_flagged": {
        await processLatePaymentEmailNotification(event, {
          env: deps.env,
          emailAdapter: deps.emailAdapter,
          metrics: deps.metrics,
        });
        return { status: "completed" };
      }

      case "notification.staff.invitation_created": {
        await processStaffInviteEmailNotification(event, {
          env: deps.env,
          emailAdapter: deps.emailAdapter,
          metrics: deps.metrics,
        });
        return { status: "completed" };
      }

      default: {
        const unknownEventType: string = event.eventType;
        await withTenant(event.tenantId, (tx) =>
          rescheduleOrDeadLetterOutboxEvent(
            tx,
            event.tenantId,
            event.id,
            event.leaseToken,
            `Unsupported outbox event type: ${unknownEventType}`,
            { forceDeadLetter: true },
          ),
        );
        deps.metrics?.recordOutboxProcessed(unknownEventType, "dead_letter");
        logWarn("outbox_unsupported_event_dead_lettered", {
          outboxEventId: event.id,
          tenantId: event.tenantId,
          eventType: unknownEventType,
        });
        return { status: "rescheduled_or_dlq" };
      }
    }
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Outbox processing failed.";
    const forceDeadLetter =
      error instanceof NotificationError && !error.retryable;

    logError("outbox_event_failed", {
      outboxEventId: event.id,
      tenantId: event.tenantId,
      eventType: event.eventType,
      attempt: event.attempts,
      maxAttempts: event.maxAttempts,
      forceDeadLetter,
      message,
    });

    try {
      const outcome = await withTenant(event.tenantId, (tx) =>
        rescheduleOrDeadLetterOutboxEvent(
          tx,
          event.tenantId,
          event.id,
          event.leaseToken,
          message,
          forceDeadLetter ? { forceDeadLetter: true } : undefined,
        ),
      );
      if (!outcome) {
        logWarn("outbox_lease_lost_on_error", {
          outboxEventId: event.id,
          tenantId: event.tenantId,
        });
      } else {
        deps.metrics?.recordOutboxProcessed(
          event.eventType,
          outcome.status === "dead_letter" ? "dead_letter" : "retried",
        );
      }
    } catch (persistError: unknown) {
      logError("outbox_reschedule_failed", {
        outboxEventId: event.id,
        tenantId: event.tenantId,
        message:
          persistError instanceof Error
            ? persistError.message
            : String(persistError),
      });
    }

    return { status: "rescheduled_or_dlq" };
  }
}

export interface PollOutboxLaneOptions {
  outboxLeaseSeconds?: number | undefined;
  mediaLeaseSeconds?: number | undefined;
}

async function pollLaneAndDispatch(
  queue: Queue<ClaimedOutboxEvent>,
  maxConcurrency: number,
  leaseSeconds: number,
  eventTypes: readonly (typeof OUTBOX_STANDARD_EVENT_TYPES[number] | typeof OUTBOX_MEDIA_EVENT_TYPES[number])[],
): Promise<number> {
  const counts = await queue.getJobCounts("wait", "active");
  const inFlight = (counts.wait ?? 0) + (counts.active ?? 0);
  const availableSlots = Math.max(0, maxConcurrency - inFlight);
  if (availableSlots <= 0) {
    return 0;
  }

  const claimed = await claimPendingOutboxEventsByTypes(
    availableSlots,
    leaseSeconds,
    eventTypes,
  );
  if (claimed.length === 0) {
    return 0;
  }

  for (const item of claimed) {
    await queue.add(item.eventType, item, {
      jobId: `${item.id}-${String(item.attempts)}`,
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: true,
    });
  }

  return claimed.length;
}

/**
 * Claims pending outbox events across lane-separated slot budgets (`haatghor-outbox`
 * for standard/notification events and `haatghor-media` for `media.product.optimize`)
 * and enqueues ephemeral `attempts: 1` BullMQ jobs.
 */
export async function pollOutboxAndDispatch(
  outboxQueue: Queue<ClaimedOutboxEvent>,
  mediaQueue?: Queue<ClaimedOutboxEvent>,
  options: PollOutboxLaneOptions = {},
): Promise<number> {
  const standardClaimed = await pollLaneAndDispatch(
    outboxQueue,
    OUTBOX_MAX_CONCURRENCY,
    options.outboxLeaseSeconds ?? OUTBOX_LEASE_SECONDS,
    OUTBOX_STANDARD_EVENT_TYPES,
  );

  const mediaClaimed = mediaQueue
    ? await pollLaneAndDispatch(
        mediaQueue,
        OUTBOX_MEDIA_MAX_CONCURRENCY,
        options.mediaLeaseSeconds ?? OUTBOX_MEDIA_LEASE_SECONDS,
        OUTBOX_MEDIA_EVENT_TYPES,
      )
    : 0;

  const totalClaimed = standardClaimed + mediaClaimed;
  if (totalClaimed > 0) {
    logInfo("outbox_batch_dispatched", {
      standardClaimed,
      mediaClaimed,
    });
  }

  return totalClaimed;
}
