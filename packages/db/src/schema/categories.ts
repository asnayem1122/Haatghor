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

export const categories = pgTable(
  "categories",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    slug: text("slug").notNull(),
    nameEn: text("name_en").notNull(),
    nameBn: text("name_bn"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("categories_tenant_id_slug_unique").on(t.tenantId, t.slug),
    unique("categories_tenant_id_id_unique").on(t.tenantId, t.id),
    check(
      "categories_slug_format_check",
      sql`${t.slug} ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'`,
    ),
    check("categories_sort_order_check", sql`${t.sortOrder} >= 0`),
    ...createTenantRlsPolicies("categories", t.tenantId),
  ],
).enableRLS();

export type Category = typeof categories.$inferSelect;
export type NewCategory = typeof categories.$inferInsert;
