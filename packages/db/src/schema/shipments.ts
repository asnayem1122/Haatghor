import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { orders } from "./orders";
import { createTenantRlsPolicies } from "./rls";
import { tenants } from "./tenants";

export const shipments = pgTable(
  "shipments",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    orderId: uuid("order_id").notNull(),
    // Composite (tenant_id, courier_config_id) ON DELETE SET NULL ("courier_config_id")
    // is applied in custom SQL migration 0007 so Drizzle does not emit an unscoped FK.
    courierConfigId: uuid("courier_config_id"),
    provider: text("provider").notNull(),
    status: text("status").notNull(),
    dispatchLeaseExpiresAt: timestamp("dispatch_lease_expires_at", {
      withTimezone: true,
      mode: "date",
    }),
    dispatchLeaseToken: uuid("dispatch_lease_token"),
    consignmentId: text("consignment_id"),
    trackingCode: text("tracking_code"),
    codAmountPaisa: integer("cod_amount_paisa").notNull(),
    providerMetadataJson: jsonb("provider_metadata_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default(sql`'{}'::jsonb`),
    lastWebhookAt: timestamp("last_webhook_at", {
      withTimezone: true,
      mode: "date",
    }),
    lastSyncedAt: timestamp("last_synced_at", {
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
    foreignKey({
      name: "shipments_tenant_order_fk",
      columns: [t.tenantId, t.orderId],
      foreignColumns: [orders.tenantId, orders.id],
    }).onDelete("cascade"),
    uniqueIndex("shipments_tenant_order_active_unique")
      .on(t.tenantId, t.orderId)
      .where(sql`${t.status} NOT IN ('cancelled', 'dispatch_failed')`),
    uniqueIndex("shipments_tenant_provider_consignment_unique")
      .on(t.tenantId, t.provider, t.consignmentId)
      .where(sql`${t.consignmentId} IS NOT NULL`),
    check("shipments_provider_check", sql`${t.provider} IN ('steadfast')`),
    check(
      "shipments_status_check",
      sql`${t.status} IN ('dispatching', 'in_review', 'pending', 'in_transit', 'partial_delivered', 'hold', 'delivered', 'returned', 'cancelled', 'dispatch_failed')`,
    ),
    check("shipments_cod_amount_paisa_check", sql`${t.codAmountPaisa} >= 0`),
    check(
      "shipments_dispatch_lease_check",
      sql`(${t.status} = 'dispatching' AND ${t.dispatchLeaseExpiresAt} IS NOT NULL AND ${t.dispatchLeaseToken} IS NOT NULL) OR (${t.status} <> 'dispatching' AND ${t.dispatchLeaseExpiresAt} IS NULL AND ${t.dispatchLeaseToken} IS NULL)`,
    ),
    ...createTenantRlsPolicies("shipments", t.tenantId),
  ],
).enableRLS();

export type Shipment = typeof shipments.$inferSelect;
export type NewShipment = typeof shipments.$inferInsert;
