import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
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
    mfsProvider: text("mfs_provider"),
    mfsReceiverNumber: text("mfs_receiver_number"),
    mfsSenderPhone: text("mfs_sender_phone"),
    mfsTrxId: text("mfs_trx_id"),
    mfsVerifiedAt: timestamp("mfs_verified_at", {
      withTimezone: true,
      mode: "date",
    }),
    mfsVerifiedBy: text("mfs_verified_by").references(() => user.id, {
      onDelete: "set null",
    }),
    restockedAt: timestamp("restocked_at", {
      withTimezone: true,
      mode: "date",
    }),
    reservationExpiresAt: timestamp("reservation_expires_at", {
      withTimezone: true,
      mode: "date",
    }),
    gatewayProvider: text("gateway_provider"),
    gatewayTranId: text("gateway_tran_id"),
    gatewayValId: text("gateway_val_id"),
    gatewaySessionKey: text("gateway_session_key"),
    gatewayUrl: text("gateway_url"),
    latePaymentFlaggedAt: timestamp("late_payment_flagged_at", {
      withTimezone: true,
      mode: "date",
    }),
    refundedAt: timestamp("refunded_at", {
      withTimezone: true,
      mode: "date",
    }),
    refundedBy: text("refunded_by").references(() => user.id, {
      onDelete: "set null",
    }),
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
    uniqueIndex("orders_tenant_mfs_trx_unique")
      .on(t.tenantId, t.mfsProvider, t.mfsTrxId)
      .where(sql`${t.mfsTrxId} IS NOT NULL AND ${t.paymentStatus} <> 'rejected'`),
    index("orders_tenant_created_at_idx").on(t.tenantId, t.createdAt),
    index("orders_tenant_order_status_created_idx").on(
      t.tenantId,
      t.orderStatus,
      t.createdAt,
    ),
    index("orders_tenant_payment_status_created_idx").on(
      t.tenantId,
      t.paymentStatus,
      t.createdAt,
    ),
    index("orders_tenant_pending_mfs_phone_idx")
      .on(t.tenantId, t.customerPhone)
      .where(
        sql`${t.paymentStatus} = 'pending_verification' AND ${t.orderStatus} <> 'cancelled'`,
      ),
    uniqueIndex("orders_tenant_gateway_tran_unique")
      .on(t.tenantId, t.gatewayTranId)
      .where(sql`${t.gatewayTranId} IS NOT NULL`),
    uniqueIndex("orders_tenant_gateway_val_unique")
      .on(t.tenantId, t.gatewayValId)
      .where(sql`${t.gatewayValId} IS NOT NULL`),
    index("orders_tenant_pending_byog_phone_idx")
      .on(t.tenantId, t.customerPhone)
      .where(
        sql`${t.paymentStatus} = 'pending_payment' AND ${t.orderStatus} <> 'cancelled'`,
      ),
    index("orders_byog_reservation_expiry_idx")
      .on(t.reservationExpiresAt)
      .where(
        sql`${t.paymentMethod} = 'byog_sslcommerz' AND ${t.paymentStatus} = 'pending_payment' AND ${t.orderStatus} = 'pending' AND ${t.restockedAt} IS NULL`,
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
    check(
      "orders_payment_method_check",
      sql`${t.paymentMethod} IN ('cod', 'manual_mfs', 'byog_sslcommerz')`,
    ),
    check(
      "orders_payment_status_check",
      sql`${t.paymentStatus} IN ('unpaid', 'pending_payment', 'pending_verification', 'paid', 'rejected', 'refunded')`,
    ),
    check(
      "orders_order_status_check",
      sql`${t.orderStatus} IN ('pending', 'confirmed', 'packed', 'shipped', 'delivered', 'returned', 'cancelled')`,
    ),
    check(
      "orders_payment_fulfillment_gate_check",
      sql`${t.paymentMethod} = 'cod' OR ${t.paymentStatus} = 'paid' OR (${t.paymentStatus} = 'refunded' AND ${t.orderStatus} IN ('cancelled', 'returned')) OR ${t.orderStatus} IN ('pending', 'cancelled')`,
    ),
    check(
      "orders_cod_mfs_null_check",
      sql`${t.paymentMethod} <> 'cod' OR (${t.mfsProvider} IS NULL AND ${t.mfsReceiverNumber} IS NULL AND ${t.mfsSenderPhone} IS NULL AND ${t.mfsTrxId} IS NULL AND ${t.mfsVerifiedAt} IS NULL AND ${t.mfsVerifiedBy} IS NULL AND ${t.reservationExpiresAt} IS NULL AND ${t.gatewayProvider} IS NULL AND ${t.gatewayTranId} IS NULL AND ${t.gatewayValId} IS NULL AND ${t.gatewaySessionKey} IS NULL AND ${t.gatewayUrl} IS NULL AND ${t.latePaymentFlaggedAt} IS NULL AND ${t.refundedAt} IS NULL AND ${t.refundedBy} IS NULL AND ${t.paymentStatus} IN ('unpaid', 'paid'))`,
    ),
    check(
      "orders_manual_mfs_fields_check",
      sql`${t.paymentMethod} <> 'manual_mfs' OR (${t.totalPaisa} > 0 AND ${t.mfsProvider} IN ('bkash', 'nagad', 'rocket') AND ${t.mfsReceiverNumber} ~ '^01[3-9][0-9]{8}$' AND ${t.mfsSenderPhone} ~ '^01[3-9][0-9]{8}$' AND ${t.mfsTrxId} = upper(btrim(${t.mfsTrxId})) AND ${t.mfsTrxId} ~ '^[A-Z0-9]{6,32}$' AND ${t.paymentStatus} IN ('pending_verification', 'paid', 'rejected') AND ((${t.paymentStatus} = 'paid' AND ${t.mfsVerifiedAt} IS NOT NULL) OR (${t.paymentStatus} <> 'paid' AND ${t.mfsVerifiedAt} IS NULL AND ${t.mfsVerifiedBy} IS NULL)) AND ${t.reservationExpiresAt} IS NULL AND ${t.gatewayProvider} IS NULL AND ${t.gatewayTranId} IS NULL AND ${t.gatewayValId} IS NULL AND ${t.gatewaySessionKey} IS NULL AND ${t.gatewayUrl} IS NULL AND ${t.latePaymentFlaggedAt} IS NULL AND ${t.refundedAt} IS NULL AND ${t.refundedBy} IS NULL)`,
    ),
    check(
      "orders_byog_sslcommerz_fields_check",
      sql`${t.paymentMethod} <> 'byog_sslcommerz' OR (${t.totalPaisa} > 0 AND ${t.mfsProvider} IS NULL AND ${t.mfsReceiverNumber} IS NULL AND ${t.mfsSenderPhone} IS NULL AND ${t.mfsTrxId} IS NULL AND ${t.mfsVerifiedAt} IS NULL AND ${t.mfsVerifiedBy} IS NULL AND ${t.gatewayProvider} = 'sslcommerz' AND ${t.gatewayTranId} IS NOT NULL AND ${t.reservationExpiresAt} IS NOT NULL AND ${t.paymentStatus} IN ('pending_payment', 'paid', 'refunded') AND (${t.paymentStatus} NOT IN ('paid', 'refunded') OR ${t.gatewayValId} IS NOT NULL) AND ((${t.paymentStatus} = 'refunded' AND ${t.refundedAt} IS NOT NULL) OR (${t.paymentStatus} <> 'refunded' AND ${t.refundedAt} IS NULL AND ${t.refundedBy} IS NULL)))`,
    ),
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
