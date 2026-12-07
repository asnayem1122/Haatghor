import { sql } from "drizzle-orm";
import { pgPolicy, pgRole, type PgColumn } from "drizzle-orm/pg-core";

export const haatghorAppRole = pgRole("haatghor_app").existing();
export const haatghorMigratorRole = pgRole("haatghor_migrator").existing();

/**
 * Transaction-scoped tenant context expression.
 * Returns NULL when `app.tenant_id` is unset or empty string `''`,
 * preventing `22P02` cast errors and failing closed (0 rows).
 */
export const currentTenantIdSql = sql`NULLIF(current_setting('app.tenant_id', true), '')::uuid`;

/**
 * Builds standard fail-closed RLS policies for `haatghor_app` and
 * permissive owner-access policy for `haatghor_migrator` (required under FORCE RLS).
 */
export function createTenantRlsPolicies(
  tableName: string,
  tenantIdColumn: PgColumn,
) {
  const matchTenant = sql`${tenantIdColumn} = ${currentTenantIdSql}`;

  return [
    pgPolicy(`${tableName}_app_isolation`, {
      as: "permissive",
      for: "all",
      to: haatghorAppRole,
      using: matchTenant,
      withCheck: matchTenant,
    }),
    pgPolicy(`${tableName}_migrator_all`, {
      as: "permissive",
      for: "all",
      to: haatghorMigratorRole,
      using: sql`true`,
      withCheck: sql`true`,
    }),
  ];
}
