import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { categories } from "./categories";
import { createTenantRlsPolicies } from "./rls";
import { tenants } from "./tenants";

export const products = pgTable(
  "products",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    categoryId: uuid("category_id").notNull(),
    slug: text("slug").notNull(),
    titleEn: text("title_en").notNull(),
    titleBn: text("title_bn"),
    searchKeywords: text("search_keywords").notNull().default(""),
    descriptionEn: text("description_en").notNull().default(""),
    descriptionBn: text("description_bn").notNull().default(""),
    status: text("status").notNull().default("draft"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("products_tenant_id_slug_unique").on(t.tenantId, t.slug),
    unique("products_tenant_id_id_unique").on(t.tenantId, t.id),
    foreignKey({
      name: "products_tenant_category_fk",
      columns: [t.tenantId, t.categoryId],
      foreignColumns: [categories.tenantId, categories.id],
    }).onDelete("restrict"),
    check(
      "products_slug_format_check",
      sql`${t.slug} ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'`,
    ),
    check(
      "products_status_check",
      sql`${t.status} IN ('draft', 'active', 'archived')`,
    ),
    ...createTenantRlsPolicies("products", t.tenantId),
  ],
).enableRLS();

export type Product = typeof products.$inferSelect;
export type NewProduct = typeof products.$inferInsert;
