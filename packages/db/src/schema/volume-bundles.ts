import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { products } from "./products";
import { createTenantRlsPolicies } from "./rls";
import { tenants } from "./tenants";

export const volumeBundles = pgTable(
  "volume_bundles",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    productId: uuid("product_id").notNull(),
    minQty: integer("min_qty").notNull(),
    discountType: text("discount_type").notNull(),
    discountValue: integer("discount_value").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("volume_bundles_tenant_product_min_qty_unique").on(
      t.tenantId,
      t.productId,
      t.minQty,
    ),
    foreignKey({
      name: "volume_bundles_tenant_product_fk",
      columns: [t.tenantId, t.productId],
      foreignColumns: [products.tenantId, products.id],
    }).onDelete("cascade"),
    check("volume_bundles_min_qty_check", sql`${t.minQty} >= 2`),
    check(
      "volume_bundles_discount_type_check",
      sql`${t.discountType} IN ('fixed_paisa', 'percent_bps')`,
    ),
    check(
      "volume_bundles_discount_value_check",
      sql`${t.discountValue} > 0 AND (${t.discountType} <> 'percent_bps' OR ${t.discountValue} <= 10000)`,
    ),
    ...createTenantRlsPolicies("volume_bundles", t.tenantId),
  ],
).enableRLS();

export type VolumeBundle = typeof volumeBundles.$inferSelect;
export type NewVolumeBundle = typeof volumeBundles.$inferInsert;
