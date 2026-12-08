import { sql } from "drizzle-orm";
import {
  check,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createTenantRlsPolicies } from "./rls";
import { tenants } from "./tenants";

export const deliveryRules = pgTable(
  "delivery_rules",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    zone: text("zone").notNull(),
    feePaisa: integer("fee_paisa").notNull(),
    freeShippingThresholdPaisa: integer("free_shipping_threshold_paisa"),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("delivery_rules_tenant_id_zone_unique").on(t.tenantId, t.zone),
    check(
      "delivery_rules_zone_check",
      sql`${t.zone} IN ('inside_dhaka', 'sub_dhaka', 'outside_dhaka')`,
    ),
    check("delivery_rules_fee_paisa_check", sql`${t.feePaisa} >= 0`),
    check(
      "delivery_rules_free_shipping_threshold_check",
      sql`${t.freeShippingThresholdPaisa} IS NULL OR ${t.freeShippingThresholdPaisa} >= 0`,
    ),
    ...createTenantRlsPolicies("delivery_rules", t.tenantId),
  ],
).enableRLS();

export type DeliveryRule = typeof deliveryRules.$inferSelect;
export type NewDeliveryRule = typeof deliveryRules.$inferInsert;
