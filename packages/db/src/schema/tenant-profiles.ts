import { sql } from "drizzle-orm";
import { pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { createTenantRlsPolicies } from "./rls";
import { tenants } from "./tenants";

export const tenantProfiles = pgTable(
  "tenant_profiles",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .unique()
      .references(() => tenants.id),
    displayName: text("display_name").notNull(),
    tagline: text("tagline").notNull().default(""),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("tenant_profiles_tenant_id_id_unique").on(t.tenantId, t.id),
    ...createTenantRlsPolicies("tenant_profiles", t.tenantId),
  ],
).enableRLS();

export type TenantProfile = typeof tenantProfiles.$inferSelect;
export type NewTenantProfile = typeof tenantProfiles.$inferInsert;
