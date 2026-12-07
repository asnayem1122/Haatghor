import { sql } from "drizzle-orm";
import { check, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { createTenantRlsPolicies } from "./rls";
import { tenants } from "./tenants";

export const domains = pgTable(
  "domains",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    hostname: text("hostname").notNull().unique(),
    verifiedAt: timestamp("verified_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      "domains_hostname_lower_check",
      sql`${t.hostname} = lower(${t.hostname})`,
    ),
    unique("domains_tenant_id_id_unique").on(t.tenantId, t.id),
    ...createTenantRlsPolicies("domains", t.tenantId),
  ],
).enableRLS();

export type Domain = typeof domains.$inferSelect;
export type NewDomain = typeof domains.$inferInsert;
