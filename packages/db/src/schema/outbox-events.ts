import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createTenantRlsPolicies } from "./rls";
import { tenants } from "./tenants";

export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    eventType: text("event_type").notNull(),
    dedupeKey: text("dedupe_key"),
    payloadJson: jsonb("payload_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    nextAttemptAt: timestamp("next_attempt_at", {
      withTimezone: true,
      mode: "date",
    })
      .notNull()
      .defaultNow(),
    leaseToken: uuid("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at", {
      withTimezone: true,
      mode: "date",
    }),
    lastError: text("last_error"),
    processedAt: timestamp("processed_at", {
      withTimezone: true,
      mode: "date",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("outbox_events_tenant_active_dedupe_unique")
      .on(t.tenantId, t.dedupeKey)
      .where(
        sql`${t.dedupeKey} IS NOT NULL AND ${t.status} IN ('pending', 'processing')`,
      ),
    index("outbox_events_pending_poll_idx")
      .on(t.nextAttemptAt, t.createdAt)
      .where(sql`${t.status} = 'pending'`),
    index("outbox_events_pending_outbox_poll_idx")
      .on(t.nextAttemptAt, t.createdAt)
      .where(
        sql`${t.status} = 'pending' AND ${t.eventType} <> 'media.product.optimize'`,
      ),
    index("outbox_events_pending_media_poll_idx")
      .on(t.nextAttemptAt, t.createdAt)
      .where(
        sql`${t.status} = 'pending' AND ${t.eventType} = 'media.product.optimize'`,
      ),
    index("outbox_events_completed_prune_idx")
      .on(t.processedAt)
      .where(sql`${t.status} = 'completed' AND ${t.processedAt} IS NOT NULL`),
    index("outbox_events_dead_letter_prune_idx")
      .on(t.updatedAt)
      .where(sql`${t.status} = 'dead_letter'`),
    index("outbox_events_processing_lease_idx")
      .on(t.leaseExpiresAt)
      .where(sql`${t.status} = 'processing'`),
    index("outbox_events_tenant_status_created_idx").on(
      t.tenantId,
      t.status,
      t.createdAt,
    ),
    check(
      "outbox_events_event_type_check",
      sql`${t.eventType} IN ('domain.host_cache.invalidate', 'payment.sslcommerz.reconcile', 'media.product.optimize', 'notification.order.placed', 'notification.order.payment_verified', 'notification.order.payment_rejected', 'notification.order.shipped', 'notification.order.late_payment_flagged', 'notification.staff.invitation_created')`,
    ),
    check(
      "outbox_events_status_check",
      sql`${t.status} IN ('pending', 'processing', 'completed', 'dead_letter')`,
    ),
    check(
      "outbox_events_attempts_check",
      sql`${t.attempts} >= 0 AND ${t.maxAttempts} > 0`,
    ),
    ...createTenantRlsPolicies("outbox_events", t.tenantId),
  ],
).enableRLS();

export type OutboxEvent = typeof outboxEvents.$inferSelect;
export type NewOutboxEvent = typeof outboxEvents.$inferInsert;
