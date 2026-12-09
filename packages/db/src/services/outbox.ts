import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type {
  OutboxEventPayloadMap,
  OutboxEventType,
} from "@haatghor/shared";
import { getDefaultDbClient, type DbClient, type DbTx } from "../client";
import { outboxEvents, type OutboxEvent } from "../schema/index";

const uuidSchema = z.string().uuid();

export interface EnqueueOutboxEventInput<T extends OutboxEventType> {
  eventType: T;
  payload: OutboxEventPayloadMap[T];
  dedupeKey?: string | null | undefined;
  maxAttempts?: number | undefined;
  nextAttemptAt?: Date | undefined;
}

export interface ClaimedOutboxEvent {
  id: string;
  tenantId: string;
  eventType: OutboxEventType;
  payloadJson: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
  leaseToken: string;
}

export function computeOutboxRetryDelaySeconds(attempts: number): number {
  return Math.min(30 * 2 ** Math.max(0, attempts - 1), 3600);
}

/**
 * Enqueues a tenant-scoped outbox event inside the caller's `withTenant()` transaction.
 * Active duplicate `(tenant_id, dedupe_key)` rows (`pending` | `processing`) are
 * idempotently coalesced and the existing active row is returned.
 */
export async function enqueueOutboxEvent<T extends OutboxEventType>(
  tx: DbTx,
  tenantId: string,
  input: EnqueueOutboxEventInput<T>,
): Promise<OutboxEvent> {
  const validTenantId = uuidSchema.parse(tenantId);
  const trimmedDedupeKey = input.dedupeKey?.trim() || null;
  const maxAttempts = input.maxAttempts ?? 5;
  const nextAttemptAt = input.nextAttemptAt ?? new Date();

  const [inserted] = await tx
    .insert(outboxEvents)
    .values({
      tenantId: validTenantId,
      eventType: input.eventType,
      dedupeKey: trimmedDedupeKey,
      payloadJson: input.payload as Record<string, unknown>,
      status: "pending",
      attempts: 0,
      maxAttempts,
      nextAttemptAt,
    })
    .onConflictDoNothing()
    .returning();

  if (inserted) {
    return inserted;
  }

  if (trimmedDedupeKey) {
    const [existing] = await tx
      .select()
      .from(outboxEvents)
      .where(
        and(
          eq(outboxEvents.tenantId, validTenantId),
          eq(outboxEvents.dedupeKey, trimmedDedupeKey),
          sql`${outboxEvents.status} IN ('pending', 'processing')`,
        ),
      )
      .limit(1);

    if (existing) {
      return existing;
    }
  }

  throw new Error("Failed to enqueue outbox event.");
}

interface ClaimedOutboxRow {
  [key: string]: unknown;
  id: string;
  tenant_id: string;
  event_type: string;
  payload_json: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
  lease_token: string;
}

/**
 * Claims pending or lease-expired outbox rows across tenants via the
 * `haatghor_migrator`-owned `SECURITY DEFINER` RPC `claim_pending_outbox_events`.
 */
export async function claimPendingOutboxEvents(
  limit = 10,
  leaseSeconds = 60,
  options: { db?: DbClient } = {},
): Promise<ClaimedOutboxEvent[]> {
  const client = options.db ?? getDefaultDbClient();
  const safeLimit = Math.max(0, Math.floor(limit));
  const safeLeaseSeconds = Math.max(1, Math.floor(leaseSeconds));

  const result = await client.execute<ClaimedOutboxRow>(sql`
    SELECT
      id,
      tenant_id,
      event_type,
      payload_json,
      attempts,
      max_attempts,
      lease_token
    FROM public.claim_pending_outbox_events(
      ${safeLimit}::int,
      ${safeLeaseSeconds}::int
    )
  `);

  return result.rows.map((row) => ({
    id: row.id,
    tenantId: row.tenant_id,
    eventType: row.event_type as OutboxEventType,
    payloadJson: row.payload_json,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    leaseToken: row.lease_token,
  }));
}

/**
 * Marks a leased outbox event `completed` inside the caller's `withTenant()` transaction.
 * Fenced on `(tenant_id, id, lease_token, status = 'processing')`.
 */
export async function completeOutboxEvent(
  tx: DbTx,
  tenantId: string,
  id: string,
  leaseToken: string,
): Promise<boolean> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validId = uuidSchema.parse(id);
  const validLeaseToken = uuidSchema.parse(leaseToken);
  const now = new Date();

  const updated = await tx
    .update(outboxEvents)
    .set({
      status: "completed",
      leaseToken: null,
      leaseExpiresAt: null,
      processedAt: now,
      lastError: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(outboxEvents.tenantId, validTenantId),
        eq(outboxEvents.id, validId),
        eq(outboxEvents.leaseToken, validLeaseToken),
        eq(outboxEvents.status, "processing"),
      ),
    )
    .returning({ id: outboxEvents.id });

  return updated.length > 0;
}

/**
 * Reschedules a leased outbox event with exponential backoff or dead-letters it
 * when `attempts >= max_attempts`, fenced on `(tenant_id, id, lease_token, status = 'processing')`.
 */
export async function rescheduleOrDeadLetterOutboxEvent(
  tx: DbTx,
  tenantId: string,
  id: string,
  leaseToken: string,
  errorMessage: string,
  retryDelaySeconds?: number,
): Promise<{ status: "pending" | "dead_letter"; attempts: number } | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validId = uuidSchema.parse(id);
  const validLeaseToken = uuidSchema.parse(leaseToken);

  const lockedResult = await tx.execute<{
    id: string;
    attempts: number;
    max_attempts: number;
  }>(sql`
    SELECT id, attempts, max_attempts
    FROM outbox_events
    WHERE tenant_id = ${validTenantId}::uuid
      AND id = ${validId}::uuid
      AND lease_token = ${validLeaseToken}::uuid
      AND status = 'processing'
    FOR UPDATE
  `);

  const row = lockedResult.rows[0];
  if (!row) {
    return null;
  }

  const now = new Date();
  const trimmedError = errorMessage.slice(0, 2000);
  const exhausted = row.attempts >= row.max_attempts;

  if (exhausted) {
    await tx
      .update(outboxEvents)
      .set({
        status: "dead_letter",
        leaseToken: null,
        leaseExpiresAt: null,
        lastError: trimmedError,
        updatedAt: now,
      })
      .where(
        and(
          eq(outboxEvents.tenantId, validTenantId),
          eq(outboxEvents.id, validId),
          eq(outboxEvents.leaseToken, validLeaseToken),
          eq(outboxEvents.status, "processing"),
        ),
      );
    return { status: "dead_letter", attempts: row.attempts };
  }

  const delaySeconds =
    retryDelaySeconds ?? computeOutboxRetryDelaySeconds(row.attempts);
  const nextAttemptAt = new Date(now.getTime() + delaySeconds * 1000);

  await tx
    .update(outboxEvents)
    .set({
      status: "pending",
      leaseToken: null,
      leaseExpiresAt: null,
      nextAttemptAt,
      lastError: trimmedError,
      updatedAt: now,
    })
    .where(
      and(
        eq(outboxEvents.tenantId, validTenantId),
        eq(outboxEvents.id, validId),
        eq(outboxEvents.leaseToken, validLeaseToken),
        eq(outboxEvents.status, "processing"),
      ),
    );

  return { status: "pending", attempts: row.attempts };
}
