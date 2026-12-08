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

export const orders = pgTable(
  "orders",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    orderNumber: text("order_number").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadHash: text("payload_hash").notNull(),
    receiptTokenHash: text("receipt_token_hash").notNull(),
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone").notNull(),
    deliveryZone: text("delivery_zone").notNull(),
    deliveryAddress: text("delivery_address").notNull(),
    customerNote: text("customer_note").notNull().default(""),
    paymentMethod: text("payment_method").notNull().default("cod"),
    paymentStatus: text("payment_status").notNull().default("unpaid"),
    orderStatus: text("order_status").notNull().default("pending"),
    couponId: uuid("coupon_id"),
    couponCode: text("coupon_code"),
    subtotalPaisa: integer("subtotal_paisa").notNull(),
    bundleDiscountPaisa: integer("bundle_discount_paisa").notNull().default(0),
    couponDiscountPaisa: integer("coupon_discount_paisa").notNull().default(0),
    deliveryFeePaisa: integer("delivery_fee_paisa").notNull(),
    totalPaisa: integer("total_paisa").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("orders_tenant_id_id_unique").on(t.tenantId, t.id),
    unique("orders_tenant_id_order_number_unique").on(
      t.tenantId,
      t.orderNumber,
    ),
    unique("orders_tenant_id_idempotency_key_unique").on(
      t.tenantId,
      t.idempotencyKey,
    ),
    check(
      "orders_order_number_format_check",
      sql`${t.orderNumber} ~ '^HG-[0-9]{6}-[0-9A-HJ-NP-TV-Z]{10}$'`,
    ),
    check(
      "orders_customer_phone_check",
      sql`${t.customerPhone} ~ '^01[3-9][0-9]{8}$'`,
    ),
    check(
      "orders_delivery_zone_check",
      sql`${t.deliveryZone} IN ('inside_dhaka', 'sub_dhaka', 'outside_dhaka')`,
    ),
    check("orders_payment_method_check", sql`${t.paymentMethod} IN ('cod')`),
    check("orders_payment_status_check", sql`${t.paymentStatus} IN ('unpaid')`),
    check("orders_order_status_check", sql`${t.orderStatus} IN ('pending')`),
    check("orders_subtotal_paisa_check", sql`${t.subtotalPaisa} >= 0`),
    check(
      "orders_bundle_discount_paisa_check",
      sql`${t.bundleDiscountPaisa} >= 0 AND ${t.bundleDiscountPaisa} <= ${t.subtotalPaisa}`,
    ),
    check(
      "orders_coupon_discount_paisa_check",
      sql`${t.couponDiscountPaisa} >= 0 AND ${t.couponDiscountPaisa} <= ${t.subtotalPaisa} - ${t.bundleDiscountPaisa}`,
    ),
    check("orders_delivery_fee_paisa_check", sql`${t.deliveryFeePaisa} >= 0`),
    check(
      "orders_total_paisa_check",
      sql`${t.totalPaisa} >= 0 AND ${t.totalPaisa} = (${t.subtotalPaisa} - ${t.bundleDiscountPaisa} - ${t.couponDiscountPaisa}) + ${t.deliveryFeePaisa}`,
    ),
    ...createTenantRlsPolicies("orders", t.tenantId),
  ],
).enableRLS();

export type Order = typeof orders.$inferSelect;
export type NewOrder = typeof orders.$inferInsert;
