import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { orders } from "./orders";
import { createTenantRlsPolicies } from "./rls";
import { tenants } from "./tenants";

export const orderEvents = pgTable(
  "order_events",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    orderId: uuid("order_id").notNull(),
    actorType: text("actor_type").notNull(),
    actorUserId: text("actor_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    eventType: text("event_type").notNull(),
    metadataJson: jsonb("metadata_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("order_events_tenant_order_created_idx").on(
      t.tenantId,
      t.orderId,
      t.createdAt,
    ),
    foreignKey({
      name: "order_events_tenant_order_fk",
      columns: [t.tenantId, t.orderId],
      foreignColumns: [orders.tenantId, orders.id],
    }).onDelete("cascade"),
    check(
      "order_events_actor_type_check",
      sql`${t.actorType} IN ('customer', 'merchant', 'webhook', 'system')`,
    ),
    ...createTenantRlsPolicies("order_events", t.tenantId),
  ],
).enableRLS();

export type OrderEvent = typeof orderEvents.$inferSelect;
export type NewOrderEvent = typeof orderEvents.$inferInsert;
