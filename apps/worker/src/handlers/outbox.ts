import type { Queue } from "bullmq";
import type { Redis } from "ioredis";
import { z } from "zod";
import {
  applySslCommerzValidation,
  claimPendingOutboxEvents,
  completeOutboxEvent,
  getOrderForByogReturnOrIpn,
  rescheduleOrDeadLetterOutboxEvent,
  type ClaimedOutboxEvent,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { SslCommerzAdapter } from "@haatghor/payments";
import { buildHostCacheKey } from "@haatghor/shared";
import { logError, logInfo, logWarn } from "../logger";

export const OUTBOX_QUEUE_NAME = "haatghor-outbox";
export const OUTBOX_MAX_CONCURRENCY = 5;
export const OUTBOX_LEASE_SECONDS = 60;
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
  sslCommerzAdapter?: SslCommerzAdapter;
}

/**
 * Executes a single claimed outbox event with network/Valkey I/O strictly outside
 * `withTenant()` and lease-fenced PostgreSQL completion/retry/DLQ inside `withTenant()`.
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

        logInfo("outbox_sslcommerz_reconciled", {
          outboxEventId: event.id,
          tenantId: event.tenantId,
          orderId: payload.orderId,
          outcome: settled.outcome,
        });
        return { status: "completed" };
      }
    }
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Outbox processing failed.";
    logError("outbox_event_failed", {
      outboxEventId: event.id,
      tenantId: event.tenantId,
      eventType: event.eventType,
      attempt: event.attempts,
      maxAttempts: event.maxAttempts,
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
        ),
      );
      if (!outcome) {
        logWarn("outbox_lease_lost_on_error", {
          outboxEventId: event.id,
          tenantId: event.tenantId,
        });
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

/**
 * Claims pending outbox events bounded by available BullMQ concurrency slots
 * (`OUTBOX_MAX_CONCURRENCY - (active + wait)`) and enqueues ephemeral `attempts: 1` jobs.
 */
export async function pollOutboxAndDispatch(
  outboxQueue: Queue<ClaimedOutboxEvent>,
): Promise<number> {
  const counts = await outboxQueue.getJobCounts("wait", "active");
  const inFlight = (counts.wait ?? 0) + (counts.active ?? 0);
  const availableSlots = Math.max(0, OUTBOX_MAX_CONCURRENCY - inFlight);
  if (availableSlots <= 0) {
    return 0;
  }

  const claimed = await claimPendingOutboxEvents(
    availableSlots,
    OUTBOX_LEASE_SECONDS,
  );
  if (claimed.length === 0) {
    return 0;
  }

  for (const item of claimed) {
    await outboxQueue.add(item.eventType, item, {
      jobId: `${item.id}-${String(item.attempts)}`,
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: true,
    });
  }

  logInfo("outbox_batch_dispatched", {
    claimedCount: claimed.length,
    availableSlots,
  });

  return claimed.length;
}
