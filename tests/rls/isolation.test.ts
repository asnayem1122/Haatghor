import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { eq, sql } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDbClient,
  createDbPool,
  type DbClient,
} from "@haatghor/db/client";
import {
  resolveTenantByDomain,
  resolveTenantBySlug,
} from "@haatghor/db/routing";
import { domains, tenantProfiles, tenants } from "@haatghor/db/schema";
import { getTenantProfileByTenantId } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";

function loadEnvFallback(filePath: string): void {
  if (!existsSync(filePath)) {
    return;
  }
  const contents = readFileSync(filePath, "utf8");
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const separatorIdx = line.indexOf("=");
    if (separatorIdx <= 0) {
      continue;
    }
    const key = line.slice(0, separatorIdx).trim();
    const value = line.slice(separatorIdx + 1).trim();
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function toTestDatabaseUrl(connectionString: string, roleLabel: string): string {
  const parsed = new URL(connectionString);
  if (parsed.pathname === "/haatghor" || parsed.pathname === "/") {
    parsed.pathname = "/haatghor_test";
  }
  if (parsed.pathname !== "/haatghor_test") {
    throw new Error(
      `${roleLabel} must target the haatghor_test database, received "${parsed.pathname}".`,
    );
  }
  return parsed.toString();
}

function extractPgErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const record = error as { code?: unknown; cause?: unknown };
  if (typeof record.code === "string") {
    return record.code;
  }
  if (record.cause !== undefined) {
    return extractPgErrorCode(record.cause);
  }
  return undefined;
}

describe("PostgreSQL 18 Dual-Role RLS Isolation (haatghor_test)", () => {
  const runSuffix = randomUUID().slice(0, 8);
  const alphaSlug = `rls-alpha-${runSuffix}`;
  const betaSlug = `rls-beta-${runSuffix}`;
  const alphaDomain = `alpha-${runSuffix}.example.com`;
  const alphaUnverifiedDomain = `unverified-${runSuffix}.example.com`;
  const betaDomain = `beta-${runSuffix}.example.com`;

  let appPool!: Pool;
  let migratorPool!: Pool;
  let initializedAppPool = false;
  let initializedMigratorPool = false;
  let appDb!: DbClient;
  let migratorDb!: DbClient;
  let tenantAId = "";
  let tenantBId = "";
  let parentAId = "";
  let parentBId = "";

  beforeAll(async () => {
    const repoRoot = resolve(import.meta.dirname, "../..");
    loadEnvFallback(resolve(repoRoot, ".env.local"));
    loadEnvFallback(resolve(repoRoot, ".env"));

    const rawAppUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
    const rawMigratorUrl =
      process.env.TEST_DATABASE_MIGRATOR_URL ??
      process.env.DATABASE_MIGRATOR_URL;

    if (!rawAppUrl || !rawMigratorUrl) {
      throw new Error(
        "DATABASE_URL and DATABASE_MIGRATOR_URL are required for RLS integration tests.",
      );
    }

    const appTestUrl = toTestDatabaseUrl(rawAppUrl, "DATABASE_URL");
    const migratorTestUrl = toTestDatabaseUrl(
      rawMigratorUrl,
      "DATABASE_MIGRATOR_URL",
    );

    appPool = createDbPool(appTestUrl, { max: 10 });
    initializedAppPool = true;
    migratorPool = createDbPool(migratorTestUrl, { max: 2 });
    initializedMigratorPool = true;
    appDb = createDbClient(appPool);
    migratorDb = createDbClient(migratorPool);

    const [insertedAlpha] = await migratorDb
      .insert(tenants)
      .values({ slug: alphaSlug, status: "active" })
      .returning({ id: tenants.id });

    const [insertedBeta] = await migratorDb
      .insert(tenants)
      .values({ slug: betaSlug, status: "suspended" })
      .returning({ id: tenants.id });

    if (!insertedAlpha || !insertedBeta) {
      throw new Error("Failed to seed test tenants.");
    }

    tenantAId = insertedAlpha.id;
    tenantBId = insertedBeta.id;

    await migratorDb.insert(domains).values([
      {
        tenantId: tenantAId,
        hostname: alphaDomain,
        verifiedAt: new Date(),
      },
      {
        tenantId: tenantAId,
        hostname: alphaUnverifiedDomain,
        verifiedAt: null,
      },
      {
        tenantId: tenantBId,
        hostname: betaDomain,
        verifiedAt: new Date(),
      },
    ]);

    await migratorDb.insert(tenantProfiles).values([
      {
        tenantId: tenantAId,
        displayName: "Alpha Jamdani House",
        tagline: "Handloom Heritage",
      },
      {
        tenantId: tenantBId,
        displayName: "Beta Muslin Studio",
        tagline: "Suspended Store",
      },
    ]);

    // Test-scoped composite FK (tenant_id, parent_id) fixture tables (never shipped in production migrations)
    await migratorPool.query(`
      CREATE TABLE IF NOT EXISTS public._test_rls_parents (
        id uuid PRIMARY KEY DEFAULT uuidv7(),
        tenant_id uuid NOT NULL REFERENCES public.tenants(id),
        title text NOT NULL,
        CONSTRAINT _test_rls_parents_tenant_id_id_unique UNIQUE (tenant_id, id)
      );
      ALTER TABLE public._test_rls_parents ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public._test_rls_parents FORCE ROW LEVEL SECURITY;
      DROP POLICY IF EXISTS _test_rls_parents_app_isolation ON public._test_rls_parents;
      CREATE POLICY _test_rls_parents_app_isolation ON public._test_rls_parents
        AS PERMISSIVE FOR ALL TO haatghor_app
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
      DROP POLICY IF EXISTS _test_rls_parents_migrator_all ON public._test_rls_parents;
      CREATE POLICY _test_rls_parents_migrator_all ON public._test_rls_parents
        AS PERMISSIVE FOR ALL TO haatghor_migrator
        USING (true) WITH CHECK (true);

      CREATE TABLE IF NOT EXISTS public._test_rls_children (
        id uuid PRIMARY KEY DEFAULT uuidv7(),
        tenant_id uuid NOT NULL REFERENCES public.tenants(id),
        parent_id uuid NOT NULL,
        label text NOT NULL,
        CONSTRAINT _test_rls_children_parent_fk
          FOREIGN KEY (tenant_id, parent_id)
          REFERENCES public._test_rls_parents(tenant_id, id)
      );
      ALTER TABLE public._test_rls_children ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public._test_rls_children FORCE ROW LEVEL SECURITY;
      DROP POLICY IF EXISTS _test_rls_children_app_isolation ON public._test_rls_children;
      CREATE POLICY _test_rls_children_app_isolation ON public._test_rls_children
        AS PERMISSIVE FOR ALL TO haatghor_app
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
      DROP POLICY IF EXISTS _test_rls_children_migrator_all ON public._test_rls_children;
      CREATE POLICY _test_rls_children_migrator_all ON public._test_rls_children
        AS PERMISSIVE FOR ALL TO haatghor_migrator
        USING (true) WITH CHECK (true);
    `);

    const parentARes = await migratorPool.query<{ id: string }>(
      "INSERT INTO public._test_rls_parents (tenant_id, title) VALUES ($1, $2) RETURNING id",
      [tenantAId, `parent-a-${runSuffix}`],
    );
    const parentBRes = await migratorPool.query<{ id: string }>(
      "INSERT INTO public._test_rls_parents (tenant_id, title) VALUES ($1, $2) RETURNING id",
      [tenantBId, `parent-b-${runSuffix}`],
    );
    parentAId = parentARes.rows[0]?.id ?? "";
    parentBId = parentBRes.rows[0]?.id ?? "";
  });

  afterAll(async () => {
    if (initializedMigratorPool) {
      await migratorPool.query(`
        DROP TABLE IF EXISTS public._test_rls_children;
        DROP TABLE IF EXISTS public._test_rls_parents;
      `);
      if (tenantAId || tenantBId) {
        await migratorPool.query(
          "DELETE FROM public.tenant_profiles WHERE tenant_id = ANY($1::uuid[])",
          [[tenantAId, tenantBId].filter(Boolean)],
        );
        await migratorPool.query(
          "DELETE FROM public.domains WHERE tenant_id = ANY($1::uuid[])",
          [[tenantAId, tenantBId].filter(Boolean)],
        );
        await migratorPool.query(
          "DELETE FROM public.tenants WHERE id = ANY($1::uuid[])",
          [[tenantAId, tenantBId].filter(Boolean)],
        );
      }
      await migratorPool.end();
    }
    if (initializedAppPool) {
      await appPool.end();
    }
  });

  it("connects to haatghor_test as haatghor_app (NOBYPASSRLS) with FORCE RLS on all tables", async () => {
    const contextRes = await appPool.query<{
      db: string;
      usr: string;
    }>("SELECT current_database() AS db, current_user AS usr");

    expect(contextRes.rows[0]).toEqual({
      db: "haatghor_test",
      usr: "haatghor_app",
    });

    const roleRes = await appPool.query<{
      rolsuper: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      rolbypassrls: boolean;
    }>(
      "SELECT rolsuper, rolcreatedb, rolcreaterole, rolbypassrls FROM pg_roles WHERE rolname = 'haatghor_app'",
    );

    expect(roleRes.rows[0]).toEqual({
      rolsuper: false,
      rolcreatedb: false,
      rolcreaterole: false,
      rolbypassrls: false,
    });

    const rlsRes = await appPool.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `SELECT relname, relrowsecurity, relforcerowsecurity
       FROM pg_class
       WHERE relnamespace = 'public'::regnamespace
         AND relname IN ('tenants', 'domains', 'tenant_profiles')
       ORDER BY relname`,
    );

    expect(rlsRes.rows).toEqual([
      {
        relname: "domains",
        relrowsecurity: true,
        relforcerowsecurity: true,
      },
      {
        relname: "tenant_profiles",
        relrowsecurity: true,
        relforcerowsecurity: true,
      },
      {
        relname: "tenants",
        relrowsecurity: true,
        relforcerowsecurity: true,
      },
    ]);
  });

  it("fails closed with 0 rows and no 22P02 error when app.tenant_id is unset or empty string", async () => {
    const client = await appPool.connect();
    try {
      const unsetTenants = await client.query("SELECT id FROM public.tenants");
      const unsetDomains = await client.query("SELECT id FROM public.domains");
      const unsetProfiles = await client.query(
        "SELECT id FROM public.tenant_profiles",
      );

      expect(unsetTenants.rows).toHaveLength(0);
      expect(unsetDomains.rows).toHaveLength(0);
      expect(unsetProfiles.rows).toHaveLength(0);

      await client.query("BEGIN");
      await client.query("SELECT set_config('app.tenant_id', '', true)");

      const emptyTenants = await client.query("SELECT id FROM public.tenants");
      const emptyDomains = await client.query("SELECT id FROM public.domains");
      const emptyProfiles = await client.query(
        "SELECT id FROM public.tenant_profiles",
      );

      expect(emptyTenants.rows).toHaveLength(0);
      expect(emptyDomains.rows).toHaveLength(0);
      expect(emptyProfiles.rows).toHaveLength(0);
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }
  });

  it("isolates SELECT/INSERT/UPDATE/DELETE across tenants and rejects cross-tenant writes with 42501", async () => {
    await withTenant(
      tenantAId,
      async (tx) => {
        const visibleTenants = await tx.select().from(tenants);
        const visibleDomains = await tx.select().from(domains);
        const visibleProfiles = await tx.select().from(tenantProfiles);

        expect(visibleTenants.map((row) => row.id)).toEqual([tenantAId]);
        expect(visibleDomains.every((row) => row.tenantId === tenantAId)).toBe(
          true,
        );
        expect(visibleDomains).toHaveLength(2);
        expect(visibleProfiles.map((row) => row.tenantId)).toEqual([tenantAId]);

        const ownProfile = await getTenantProfileByTenantId(tx, tenantAId);
        expect(ownProfile?.displayName).toBe("Alpha Jamdani House");

        const crossProfile = await getTenantProfileByTenantId(tx, tenantBId);
        expect(crossProfile).toBeNull();

        // Cross-tenant UPDATE affects 0 rows
        const updatedCross = await tx
          .update(tenantProfiles)
          .set({ displayName: "Tampered Beta" })
          .where(eq(tenantProfiles.tenantId, tenantBId))
          .returning({ id: tenantProfiles.id });
        expect(updatedCross).toHaveLength(0);

        // Cross-tenant DELETE affects 0 rows
        const deletedCross = await tx
          .delete(tenantProfiles)
          .where(eq(tenantProfiles.tenantId, tenantBId))
          .returning({ id: tenantProfiles.id });
        expect(deletedCross).toHaveLength(0);
      },
      { db: appDb },
    );

    // Cross-tenant INSERT fails RLS WITH CHECK (42501) in its own transaction
    let insertError: unknown;
    try {
      await withTenant(
        tenantAId,
        async (tx) => {
          await tx.insert(tenantProfiles).values({
            tenantId: tenantBId,
            displayName: "Forged Beta",
            tagline: "Blocked",
          });
        },
        { db: appDb },
      );
    } catch (err) {
      insertError = err;
    }
    expect(extractPgErrorCode(insertError)).toBe("42501");

    // Re-assigning own row to tenantBId fails RLS WITH CHECK (42501) in its own transaction
    let hijackError: unknown;
    try {
      await withTenant(
        tenantAId,
        async (tx) => {
          await tx
            .update(tenantProfiles)
            .set({ tenantId: tenantBId })
            .where(eq(tenantProfiles.tenantId, tenantAId));
        },
        { db: appDb },
      );
    } catch (err) {
      hijackError = err;
    }
    expect(extractPgErrorCode(hijackError)).toBe("42501");

    // Direct writes on tenants/domains by haatghor_app must be denied (42501)
    let tenantInsertErr: unknown;
    try {
      await appPool.query(
        "INSERT INTO public.tenants (slug, status) VALUES ($1, 'active')",
        [`rogue-${runSuffix}`],
      );
    } catch (err) {
      tenantInsertErr = err;
    }
    expect(extractPgErrorCode(tenantInsertErr)).toBe("42501");

    // Verify Beta profile stayed untouched
    const [betaAfter] = await migratorDb
      .select()
      .from(tenantProfiles)
      .where(eq(tenantProfiles.tenantId, tenantBId));
    expect(betaAfter?.displayName).toBe("Beta Muslin Studio");
  });

  it("reuses matching nested withTenant() transactions and throws on tenant mismatch", async () => {
    await withTenant(
      tenantAId,
      async () => {
        const nestedProfile = await withTenant(
          tenantAId,
          async (innerTx) => getTenantProfileByTenantId(innerTx, tenantAId),
          { db: appDb },
        );
        expect(nestedProfile?.displayName).toBe("Alpha Jamdani House");

        await expect(
          withTenant(
            tenantBId,
            async () => Promise.resolve("unreachable"),
            { db: appDb },
          ),
        ).rejects.toThrow(/Tenant context mismatch/);
      },
      { db: appDb },
    );
  });

  it("prevents app.tenant_id leaks across 24+ concurrent interleaved transactions and rollbacks", async () => {
    const tasks = Array.from({ length: 24 }, (_, idx) => {
      const useAlpha = idx % 2 === 0;
      const targetTenantId = useAlpha ? tenantAId : tenantBId;
      const shouldRollback = idx % 5 === 0;

      return (async () => {
        if (shouldRollback) {
          await expect(
            withTenant(
              targetTenantId,
              async (tx) => {
                await tx.execute(
                  sql`SELECT current_setting('app.tenant_id', true)`,
                );
                throw new Error(`Intentional rollback #${String(idx)}`);
              },
              { db: appDb },
            ),
          ).rejects.toThrow(/Intentional rollback/);
          return { rolledBack: true, targetTenantId };
        }

        const result = await withTenant(
          targetTenantId,
          async (tx) => {
            const settingRes = await tx.execute<{ current_tenant: string }>(
              sql`SELECT current_setting('app.tenant_id', true) AS current_tenant`,
            );
            const profileRows = await tx.select().from(tenantProfiles);
            return {
              currentTenant: settingRes.rows[0]?.current_tenant,
              profileTenantIds: profileRows.map((row) => row.tenantId),
            };
          },
          { db: appDb },
        );

        expect(result.currentTenant).toBe(targetTenantId);
        expect(result.profileTenantIds).toEqual([targetTenantId]);
        return { rolledBack: false, targetTenantId };
      })();
    });

    await Promise.all(tasks);

    // Pooled connections must have zero residual app.tenant_id after transactions/rollbacks
    const poolChecks = await Promise.all(
      Array.from({ length: 10 }, async () => {
        const client = await appPool.connect();
        try {
          const res = await client.query<{ val: string | null }>(
            "SELECT NULLIF(current_setting('app.tenant_id', true), '') AS val",
          );
          const rows = await client.query("SELECT id FROM public.tenant_profiles");
          return {
            val: res.rows[0]?.val ?? null,
            rowCount: rows.rows.length,
          };
        } finally {
          client.release();
        }
      }),
    );

    for (const check of poolChecks) {
      expect(check.val).toBeNull();
      expect(check.rowCount).toBe(0);
    }
  });

  it("resolves active vs suspended vs unverified hosts via SECURITY DEFINER functions", async () => {
    const activeSlugRes = await resolveTenantBySlug(alphaSlug, appPool);
    expect(activeSlugRes).toEqual({
      tenantId: tenantAId,
      slug: alphaSlug,
      status: "active",
    });

    const suspendedSlugRes = await resolveTenantBySlug(betaSlug, appPool);
    expect(suspendedSlugRes).toEqual({
      tenantId: tenantBId,
      slug: betaSlug,
      status: "suspended",
    });

    expect(
      await resolveTenantBySlug(`missing-${runSuffix}`, appPool),
    ).toBeNull();

    const verifiedAlphaRes = await resolveTenantByDomain(alphaDomain, appPool);
    expect(verifiedAlphaRes).toEqual({
      tenantId: tenantAId,
      slug: alphaSlug,
      status: "active",
    });

    const verifiedBetaRes = await resolveTenantByDomain(betaDomain, appPool);
    expect(verifiedBetaRes).toEqual({
      tenantId: tenantBId,
      slug: betaSlug,
      status: "suspended",
    });

    // Unverified custom domain (verified_at IS NULL) must return null
    expect(
      await resolveTenantByDomain(alphaUnverifiedDomain, appPool),
    ).toBeNull();

    expect(
      await resolveTenantByDomain(`unknown-${runSuffix}.example.com`, appPool),
    ).toBeNull();
  });

  it("enforces composite foreign keys (tenant_id, parent_id) and rejects cross-tenant references with 23503", async () => {
    await withTenant(
      tenantAId,
      async (tx) => {
        await tx.execute(
          sql`INSERT INTO public._test_rls_children (tenant_id, parent_id, label) VALUES (${tenantAId}::uuid, ${parentAId}::uuid, 'valid-own-parent')`,
        );

        let fkError: unknown;
        try {
          await tx.execute(
            sql`INSERT INTO public._test_rls_children (tenant_id, parent_id, label) VALUES (${tenantAId}::uuid, ${parentBId}::uuid, 'cross-tenant-parent')`,
          );
        } catch (err) {
          fkError = err;
        }
        expect(extractPgErrorCode(fkError)).toBe("23503");
      },
      { db: appDb },
    );
  });
});
