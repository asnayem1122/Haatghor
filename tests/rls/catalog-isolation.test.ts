import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDbClient,
  createDbPool,
  type DbClient,
} from "@haatghor/db/client";
import {
  categories,
  coupons,
  deliveryRules,
  organization,
  productMedia,
  products,
  productVariants,
  tenants,
  volumeBundles,
} from "@haatghor/db/schema";
import {
  createCategory,
  createCoupon,
  createProduct,
  createProductMedia,
  createVariant,
  createVolumeBundle,
  deleteVariant,
  deprovisionUnlinkedTenant,
  provisionTenantStore,
  seedDefaultDeliveryRules,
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

function toTestDatabaseUrl(connectionString: string, roleLabel: string): string {
  const parsed = new URL(connectionString);
  if (parsed.pathname === "/haatghor" || parsed.pathname === "/") {
    parsed.pathname = "/haatghor_test";
  }
  if (parsed.pathname !== "/haatghor_test") {
    throw new Error(
      `${roleLabel} must target haatghor_test, got "${parsed.pathname}".`,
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

describe("Gate 2 PostgreSQL 18 Catalog RLS, Composite FKs & Provisioning RPCs", () => {
  let appPool: Pool;
  let migratorPool: Pool;
  let appDb: DbClient & { $client: Pool };
  let migratorDb: DbClient & { $client: Pool };

  const createdTenantIds: string[] = [];
  const createdOrgIds: string[] = [];

  let tenantAId = "";
  let tenantBId = "";
  let categoryAId = "";
  let categoryBId = "";
  let productA1Id = "";
  let productA2Id = "";
  let productB1Id = "";
  let variantA1Id = "";
  let variantA2Id = "";

  beforeAll(async () => {
    loadEnvFallback(resolve(process.cwd(), ".env.local"));
    loadEnvFallback(resolve(process.cwd(), ".env"));

    const appUrl = toTestDatabaseUrl(
      process.env.DATABASE_URL ??
        "postgresql://haatghor_app:haatghor_app_dev@localhost:5432/haatghor_test",
      "DATABASE_URL",
    );
    const migratorUrl = toTestDatabaseUrl(
      process.env.DATABASE_MIGRATOR_URL ??
        "postgresql://haatghor_migrator:haatghor_migrator_dev@localhost:5432/haatghor_test",
      "DATABASE_MIGRATOR_URL",
    );

    appPool = createDbPool(appUrl, { max: 4 });
    migratorPool = createDbPool(migratorUrl, { max: 2 });
    appDb = createDbClient(appPool);
    migratorDb = createDbClient(migratorPool);

    const suffix = randomUUID().slice(0, 8);
    tenantAId = await provisionTenantStore(`g2-a-${suffix}`, appDb);
    tenantBId = await provisionTenantStore(`g2-b-${suffix}`, appDb);
    createdTenantIds.push(tenantAId, tenantBId);

    const orgAId = `org-a-${suffix}`;
    const orgBId = `org-b-${suffix}`;
    await appDb.insert(organization).values([
      {
        id: orgAId,
        name: "Shop A",
        slug: `g2-a-${suffix}`,
        tenantId: tenantAId,
      },
      {
        id: orgBId,
        name: "Shop B",
        slug: `g2-b-${suffix}`,
        tenantId: tenantBId,
      },
    ]);
    createdOrgIds.push(orgAId, orgBId);

    await withTenant(
      tenantAId,
      async (tx) => {
        await seedDefaultDeliveryRules(tx, tenantAId);
        const catA = await createCategory(tx, tenantAId, {
          slug: "panjabi",
          nameEn: "Panjabi",
        });
        categoryAId = catA.id;
        const prodA1 = await createProduct(tx, tenantAId, {
          categoryId: categoryAId,
          slug: "prod-a1",
          titleEn: "Product A1",
          status: "active",
        });
        const prodA2 = await createProduct(tx, tenantAId, {
          categoryId: categoryAId,
          slug: "prod-a2",
          titleEn: "Product A2",
          status: "active",
        });
        productA1Id = prodA1.id;
        productA2Id = prodA2.id;

        const varA1 = await createVariant(tx, tenantAId, productA1Id, {
          sku: `SKU-A1-${suffix}`,
          title: "Default A1",
          pricePaisa: 100_000,
          stockQty: 10,
        });
        const varA2 = await createVariant(tx, tenantAId, productA2Id, {
          sku: `SKU-A2-${suffix}`,
          title: "Default A2",
          pricePaisa: 120_000,
          stockQty: 5,
        });
        variantA1Id = varA1.id;
        variantA2Id = varA2.id;

        await createVolumeBundle(tx, tenantAId, {
          productId: productA1Id,
          minQty: 2,
          discountType: "fixed_paisa",
          discountValue: 10_000,
        });
        await createCoupon(tx, tenantAId, {
          code: "SAVEA",
          discountType: "fixed_paisa",
          discountValue: 5_000,
        });
      },
      { db: appDb },
    );

    await withTenant(
      tenantBId,
      async (tx) => {
        await seedDefaultDeliveryRules(tx, tenantBId);
        const catB = await createCategory(tx, tenantBId, {
          slug: "skincare",
          nameEn: "Skincare",
        });
        categoryBId = catB.id;
        const prodB1 = await createProduct(tx, tenantBId, {
          categoryId: categoryBId,
          slug: "prod-b1",
          titleEn: "Product B1",
          status: "active",
        });
        productB1Id = prodB1.id;
        await createVariant(tx, tenantBId, productB1Id, {
          sku: `SKU-B1-${suffix}`,
          title: "Default B1",
          pricePaisa: 80_000,
          stockQty: 12,
        });
        await createVolumeBundle(tx, tenantBId, {
          productId: productB1Id,
          minQty: 2,
          discountType: "percent_bps",
          discountValue: 1_000,
        });
        await createCoupon(tx, tenantBId, {
          code: "SAVEB",
          discountType: "fixed_paisa",
          discountValue: 5_000,
        });
      },
      { db: appDb },
    );
  });

  afterAll(async () => {
    for (const orgId of createdOrgIds) {
      await migratorDb.delete(organization).where(eq(organization.id, orgId));
    }
    for (const tid of createdTenantIds) {
      await migratorDb.delete(productMedia).where(eq(productMedia.tenantId, tid));
      await migratorDb.delete(volumeBundles).where(eq(volumeBundles.tenantId, tid));
      await migratorDb
        .delete(productVariants)
        .where(eq(productVariants.tenantId, tid));
      await migratorDb.delete(products).where(eq(products.tenantId, tid));
      await migratorDb.delete(categories).where(eq(categories.tenantId, tid));
      await migratorDb.delete(coupons).where(eq(coupons.tenantId, tid));
      await migratorDb.delete(deliveryRules).where(eq(deliveryRules.tenantId, tid));
      await migratorDb.delete(tenants).where(eq(tenants.id, tid));
    }
    await appPool.end();
    await migratorPool.end();
  });

  it("enforces ENABLE + FORCE ROW LEVEL SECURITY on all 7 new tenant tables", async () => {
    const result = await migratorPool.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname IN (
        'delivery_rules', 'categories', 'products', 'product_variants',
        'product_media', 'volume_bundles', 'coupons'
      )
      ORDER BY relname;
    `);

    expect(result.rows).toHaveLength(7);
    for (const row of result.rows) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }
  });

  it("returns 0 rows when app.tenant_id is unset across all 7 tables", async () => {
    expect(await appDb.select().from(deliveryRules)).toHaveLength(0);
    expect(await appDb.select().from(categories)).toHaveLength(0);
    expect(await appDb.select().from(products)).toHaveLength(0);
    expect(await appDb.select().from(productVariants)).toHaveLength(0);
    expect(await appDb.select().from(productMedia)).toHaveLength(0);
    expect(await appDb.select().from(volumeBundles)).toHaveLength(0);
    expect(await appDb.select().from(coupons)).toHaveLength(0);
  });

  it("isolates SELECT/UPDATE/DELETE and rejects cross-tenant INSERT (42501)", async () => {
    await withTenant(
      tenantAId,
      async (tx) => {
        const visibleProducts = await tx.select().from(products);
        expect(visibleProducts.every((p) => p.tenantId === tenantAId)).toBe(
          true,
        );

        const updatedB = await tx
          .update(products)
          .set({ titleEn: "Hijacked" })
          .where(eq(products.id, productB1Id))
          .returning();
        expect(updatedB).toHaveLength(0);

        const deletedB = await tx
          .delete(coupons)
          .where(eq(coupons.tenantId, tenantBId))
          .returning();
        expect(deletedB).toHaveLength(0);

        let caughtCode: string | undefined;
        try {
          await tx.insert(categories).values({
            tenantId: tenantBId,
            slug: "hijack-cat",
            nameEn: "Hijack",
          });
        } catch (error: unknown) {
          caughtCode = extractPgErrorCode(error);
        }
        expect(caughtCode).toBe("42501");
      },
      { db: appDb },
    );
  });

  it("rejects cross-tenant composite FKs and cross-product product_media.variant_id (23503)", async () => {
    // Isolate each expected-to-fail FK insert in its own transaction so the first
    // 23503 error does not put the transaction into 25P02 (in_failed_sql_transaction).
    await withTenant(
      tenantAId,
      async (tx) => {
        // Cross-tenant categoryId on products
        let catFkErr: string | undefined;
        try {
          await createProduct(tx, tenantAId, {
            categoryId: categoryBId,
            slug: "cross-tenant-cat",
            titleEn: "Cross Tenant Cat",
          });
        } catch (error: unknown) {
          catFkErr = extractPgErrorCode(error);
        }
        expect(catFkErr).toBe("23503");
      },
      { db: appDb },
    );

    await withTenant(
      tenantAId,
      async (tx) => {
        // Cross-product variantId on product_media (variantA2 belongs to productA2, not productA1)
        const key = `tenants/${tenantAId}/products/${randomUUID()}.webp`;
        let mediaVariantFkErr: string | undefined;
        try {
          await createProductMedia(tx, tenantAId, {
            productId: productA1Id,
            variantId: variantA2Id,
            storageKey: key,
          });
        } catch (error: unknown) {
          mediaVariantFkErr = extractPgErrorCode(error);
        }
        expect(mediaVariantFkErr).toBe("23503");
      },
      { db: appDb },
    );
  });

  it("nullifies product_media.variant_id on variant deletion without deleting media", async () => {
    const key = `tenants/${tenantAId}/products/${randomUUID()}.webp`;
    let mediaId = "";

    await withTenant(
      tenantAId,
      async (tx) => {
        const media = await createProductMedia(tx, tenantAId, {
          productId: productA1Id,
          variantId: variantA1Id,
          storageKey: key,
          altText: "Panjabi front",
        });
        expect(media).not.toBeNull();
        mediaId = media?.id ?? "";

        const deleted = await deleteVariant(tx, tenantAId, variantA1Id);
        expect(deleted).toBe(true);

        const remaining = await tx
          .select()
          .from(productMedia)
          .where(
            and(
              eq(productMedia.tenantId, tenantAId),
              eq(productMedia.id, mediaId),
            ),
          );
        expect(remaining).toHaveLength(1);
        expect(remaining[0]?.variantId).toBeNull();
      },
      { db: appDb },
    );
  });

  it("enforces provision_tenant_store slug rules and deprovision_unlinked_tenant guard", async () => {
    // Reserved slug rejected with 23514
    let reservedErr: string | undefined;
    try {
      await provisionTenantStore("app", appDb);
    } catch (error: unknown) {
      reservedErr = extractPgErrorCode(error);
    }
    expect(reservedErr).toBe("23514");

    // Linked tenant is NOT deleted by deprovision_unlinked_tenant
    await deprovisionUnlinkedTenant(tenantAId, appDb);
    const stillExists = await migratorDb
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tenantAId));
    expect(stillExists).toHaveLength(1);

    // Unlinked fresh tenant IS deleted by deprovision_unlinked_tenant
    const tempSlug = `temp-${randomUUID().slice(0, 8)}`;
    const tempId = await provisionTenantStore(tempSlug, appDb);
    await deprovisionUnlinkedTenant(tempId, appDb);
    const afterDeprovision = await migratorDb
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tempId));
    expect(afterDeprovision).toHaveLength(0);
  });
});
