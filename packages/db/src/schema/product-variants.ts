import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { products } from "./products";
import { createTenantRlsPolicies } from "./rls";
import { tenants } from "./tenants";

export interface VariantOptionsJson {
  color_hex?: string;
  [key: string]: string | undefined;
}

export const productVariants = pgTable(
  "product_variants",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    productId: uuid("product_id").notNull(),
    sku: text("sku").notNull(),
    title: text("title").notNull(),
    optionsJson: jsonb("options_json")
      .$type<VariantOptionsJson>()
      .notNull()
      .default({}),
    pricePaisa: integer("price_paisa").notNull(),
    compareAtPaisa: integer("compare_at_paisa"),
    stockQty: integer("stock_qty").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("product_variants_tenant_id_sku_unique").on(t.tenantId, t.sku),
    unique("product_variants_tenant_id_id_unique").on(t.tenantId, t.id),
    unique("product_variants_tenant_id_product_id_id_unique").on(
      t.tenantId,
      t.productId,
      t.id,
    ),
    foreignKey({
      name: "product_variants_tenant_product_fk",
      columns: [t.tenantId, t.productId],
      foreignColumns: [products.tenantId, products.id],
    }).onDelete("cascade"),
    check("product_variants_price_paisa_check", sql`${t.pricePaisa} >= 0`),
    check(
      "product_variants_compare_at_paisa_check",
      sql`${t.compareAtPaisa} IS NULL OR ${t.compareAtPaisa} >= ${t.pricePaisa}`,
    ),
    check("product_variants_stock_qty_check", sql`${t.stockQty} >= 0`),
    ...createTenantRlsPolicies("product_variants", t.tenantId),
  ],
).enableRLS();

export type ProductVariant = typeof productVariants.$inferSelect;
export type NewProductVariant = typeof productVariants.$inferInsert;
