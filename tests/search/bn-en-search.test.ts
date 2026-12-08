import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDbClient,
  createDbPool,
  type DbClient,
} from "@haatghor/db/client";
import { categories, products, tenants } from "@haatghor/db/schema";
import {
  createCategory,
  createProduct,
  provisionTenantStore,
  searchProducts,
} from "@haatghor/db/service";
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

function toTestDatabaseUrl(connectionString: string): string {
  const parsed = new URL(connectionString);
  if (parsed.pathname === "/haatghor" || parsed.pathname === "/") {
    parsed.pathname = "/haatghor_test";
  }
  return parsed.toString();
}

describe("PostgreSQL 18 pg_trgm + tsvector Bangla/English Search", () => {
  let appPool: Pool;
  let migratorPool: Pool;
  let appDb: DbClient & { $client: Pool };
  let migratorDb: DbClient & { $client: Pool };

  let tenantAId = "";
  let tenantBId = "";

  beforeAll(async () => {
    loadEnvFallback(resolve(process.cwd(), ".env.local"));
    loadEnvFallback(resolve(process.cwd(), ".env"));

    appPool = createDbPool(
      toTestDatabaseUrl(
        process.env.DATABASE_URL ??
          "postgresql://haatghor_app:haatghor_app_dev@localhost:5432/haatghor_test",
      ),
      { max: 4 },
    );
    migratorPool = createDbPool(
      toTestDatabaseUrl(
        process.env.DATABASE_MIGRATOR_URL ??
          "postgresql://haatghor_migrator:haatghor_migrator_dev@localhost:5432/haatghor_test",
      ),
      { max: 2 },
    );
    appDb = createDbClient(appPool);
    migratorDb = createDbClient(migratorPool);

    const suffix = randomUUID().slice(0, 8);
    tenantAId = await provisionTenantStore(`srch-a-${suffix}`, appDb);
    tenantBId = await provisionTenantStore(`srch-b-${suffix}`, appDb);

    await withTenant(
      tenantAId,
      async (tx) => {
        const cat = await createCategory(tx, tenantAId, {
          slug: "apparel",
          nameEn: "Apparel",
        });
        await createProduct(tx, tenantAId, {
          categoryId: cat.id,
          slug: "handloom-cotton-panjabi",
          titleEn: "Handloom Cotton Panjabi",
          titleBn: "হ্যান্ডলুম কটন পাঞ্জাবি",
          searchKeywords: "panjabi punjabi eid",
          status: "active",
        });
        await createProduct(tx, tenantAId, {
          categoryId: cat.id,
          slug: "authentic-dhakai-jamdani",
          titleEn: "Authentic Dhakai Jamdani",
          titleBn: "আসল ঢাকাই জামদানি",
          searchKeywords: "jamdani saree sharee",
          status: "active",
        });
      },
      { db: appDb },
    );

    await withTenant(
      tenantBId,
      async (tx) => {
        const catB = await createCategory(tx, tenantBId, {
          slug: "apparel-b",
          nameEn: "Apparel B",
        });
        await createProduct(tx, tenantBId, {
          categoryId: catB.id,
          slug: "tenant-b-panjabi",
          titleEn: "Tenant B Silk Panjabi",
          titleBn: "সিল্ক পাঞ্জাবি",
          searchKeywords: "panjabi",
          status: "active",
        });
      },
      { db: appDb },
    );
  });

  afterAll(async () => {
    for (const tid of [tenantAId, tenantBId]) {
      if (!tid) continue;
      await migratorDb.delete(products).where(eq(products.tenantId, tid));
      await migratorDb.delete(categories).where(eq(categories.tenantId, tid));
      await migratorDb.delete(tenants).where(eq(tenants.id, tid));
    }
    await appPool.end();
    await migratorPool.end();
  });

  it("matches English typos ('panjbi', 'jamdny') and Bangla ('পাঞ্জাবি') with tenant isolation", async () => {
    await withTenant(
      tenantAId,
      async (tx) => {
        const panjbiHits = await searchProducts(tx, tenantAId, "panjbi");
        expect(panjbiHits.map((p) => p.slug)).toContain(
          "handloom-cotton-panjabi",
        );
        expect(panjbiHits.every((p) => p.tenantId === tenantAId)).toBe(true);

        const jamdnyHits = await searchProducts(tx, tenantAId, "jamdny");
        expect(jamdnyHits.map((p) => p.slug)).toContain(
          "authentic-dhakai-jamdani",
        );

        const banglaHits = await searchProducts(tx, tenantAId, "পাঞ্জাবি");
        expect(banglaHits.map((p) => p.slug)).toContain(
          "handloom-cotton-panjabi",
        );
        expect(banglaHits.every((p) => p.tenantId === tenantAId)).toBe(true);
      },
      { db: appDb },
    );
  });

  it("falls back to recent tenant products for empty or 1-char queries", async () => {
    await withTenant(
      tenantAId,
      async (tx) => {
        const emptyHits = await searchProducts(tx, tenantAId, " ");
        expect(emptyHits).toHaveLength(2);

        const shortHits = await searchProducts(tx, tenantAId, "p");
        expect(shortHits).toHaveLength(2);
      },
      { db: appDb },
    );
  });
});
