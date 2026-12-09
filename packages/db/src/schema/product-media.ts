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

export const productMedia = pgTable(
  "product_media",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    productId: uuid("product_id").notNull(),
    variantId: uuid("variant_id"),
    storageKey: text("storage_key").notNull(),
    mediaStatus: text("media_status").notNull().default("raw"),
    altText: text("alt_text").notNull().default(""),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("product_media_tenant_id_storage_key_unique").on(
      t.tenantId,
      t.storageKey,
    ),
    foreignKey({
      name: "product_media_tenant_product_fk",
      columns: [t.tenantId, t.productId],
      foreignColumns: [products.tenantId, products.id],
    }).onDelete("cascade"),
    check(
      "product_media_storage_key_check",
      sql`${t.storageKey} ~ ('^tenants/' || ${t.tenantId}::text || '/products/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(jpg|jpeg|png|webp|avif)$')`,
    ),
    check("product_media_sort_order_check", sql`${t.sortOrder} >= 0`),
    check(
      "product_media_media_status_check",
      sql`${t.mediaStatus} IN ('raw', 'optimized', 'failed')`,
    ),
    ...createTenantRlsPolicies("product_media", t.tenantId),
  ],
).enableRLS();

export type ProductMedia = typeof productMedia.$inferSelect;
export type NewProductMedia = typeof productMedia.$inferInsert;
