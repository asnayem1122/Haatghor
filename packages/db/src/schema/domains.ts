import { sql } from "drizzle-orm";
import {
  check,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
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
    hostname: text("hostname").notNull(),
    verificationToken: text("verification_token"),
    verifiedAt: timestamp("verified_at", { withTimezone: true, mode: "date" }),
    lastCheckedAt: timestamp("last_checked_at", {
      withTimezone: true,
      mode: "date",
    }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("domains_tenant_hostname_unique").on(t.tenantId, t.hostname),
    uniqueIndex("domains_verified_hostname_unique")
      .on(t.hostname)
      .where(sql`${t.verifiedAt} IS NOT NULL`),
    check(
      "domains_hostname_lower_check",
      sql`${t.hostname} = lower(${t.hostname})`,
    ),
    check(
      "domains_hostname_format_check",
      sql`length(${t.hostname}) <= 253 AND ${t.hostname} !~ '\\s'`,
    ),
    unique("domains_tenant_id_id_unique").on(t.tenantId, t.id),
    ...createTenantRlsPolicies("domains", t.tenantId),
  ],
).enableRLS();

export type Domain = typeof domains.$inferSelect;
export type NewDomain = typeof domains.$inferInsert;
