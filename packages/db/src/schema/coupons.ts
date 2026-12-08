import { sql } from "drizzle-orm";
import {
  boolean,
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

export const coupons = pgTable(
  "coupons",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    code: text("code").notNull(),
    discountType: text("discount_type").notNull(),
    discountValue: integer("discount_value").notNull(),
    maxDiscountPaisa: integer("max_discount_paisa"),
    minOrderPaisa: integer("min_order_paisa").notNull().default(0),
    startsAt: timestamp("starts_at", { withTimezone: true, mode: "date" }),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }),
    maxUses: integer("max_uses"),
    usedCount: integer("used_count").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("coupons_tenant_id_code_unique").on(t.tenantId, t.code),
    unique("coupons_tenant_id_id_unique").on(t.tenantId, t.id),
    check(
      "coupons_code_format_check",
      sql`${t.code} = upper(btrim(${t.code})) AND length(${t.code}) BETWEEN 2 AND 32`,
    ),
    check(
      "coupons_discount_type_check",
      sql`${t.discountType} IN ('fixed_paisa', 'percent_bps')`,
    ),
    check(
      "coupons_discount_value_check",
      sql`${t.discountValue} > 0 AND (${t.discountType} <> 'percent_bps' OR ${t.discountValue} <= 10000)`,
    ),
    check(
      "coupons_max_discount_paisa_check",
      sql`${t.maxDiscountPaisa} IS NULL OR ${t.maxDiscountPaisa} > 0`,
    ),
    check("coupons_min_order_paisa_check", sql`${t.minOrderPaisa} >= 0`),
    check(
      "coupons_max_uses_check",
      sql`${t.maxUses} IS NULL OR ${t.maxUses} > 0`,
    ),
    check("coupons_used_count_check", sql`${t.usedCount} >= 0`),
    check(
      "coupons_used_lte_max_uses_check",
      sql`${t.maxUses} IS NULL OR ${t.usedCount} <= ${t.maxUses}`,
    ),
    check(
      "coupons_date_window_check",
      sql`${t.expiresAt} IS NULL OR ${t.startsAt} IS NULL OR ${t.expiresAt} > ${t.startsAt}`,
    ),
    ...createTenantRlsPolicies("coupons", t.tenantId),
  ],
).enableRLS();

export type Coupon = typeof coupons.$inferSelect;
export type NewCoupon = typeof coupons.$inferInsert;
