import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { orders } from "./orders";
import { createTenantRlsPolicies } from "./rls";
import { tenants } from "./tenants";

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    orderId: uuid("order_id").notNull(),
    productId: uuid("product_id"),
    variantId: uuid("variant_id"),
    productTitleEn: text("product_title_en").notNull(),
    productTitleBn: text("product_title_bn"),
    variantTitle: text("variant_title").notNull(),
    sku: text("sku").notNull(),
    unitPricePaisa: integer("unit_price_paisa").notNull(),
    qty: integer("qty").notNull(),
    bundleDiscountPaisa: integer("bundle_discount_paisa").notNull().default(0),
    lineTotalPaisa: integer("line_total_paisa").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("order_items_tenant_order_idx").on(t.tenantId, t.orderId),
    foreignKey({
      name: "order_items_tenant_order_fk",
      columns: [t.tenantId, t.orderId],
      foreignColumns: [orders.tenantId, orders.id],
    }).onDelete("cascade"),
    check("order_items_unit_price_paisa_check", sql`${t.unitPricePaisa} >= 0`),
    check("order_items_qty_check", sql`${t.qty} BETWEEN 1 AND 99`),
    check(
      "order_items_bundle_discount_paisa_check",
      sql`${t.bundleDiscountPaisa} >= 0 AND ${t.bundleDiscountPaisa} <= ${t.unitPricePaisa} * ${t.qty}`,
    ),
    check(
      "order_items_line_total_paisa_check",
      sql`${t.lineTotalPaisa} >= 0 AND ${t.lineTotalPaisa} = ${t.unitPricePaisa} * ${t.qty} - ${t.bundleDiscountPaisa}`,
    ),
    ...createTenantRlsPolicies("order_items", t.tenantId),
  ],
).enableRLS();

export type OrderItem = typeof orderItems.$inferSelect;
export type NewOrderItem = typeof orderItems.$inferInsert;
