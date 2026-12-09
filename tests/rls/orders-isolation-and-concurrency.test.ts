import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { StorefrontAppError } from "@haatghor/shared";
import {
  createDbClient,
  createDbPool,
  type DbClient,
} from "@haatghor/db/client";
import {
  categories,
  coupons,
  deliveryRules,
  orderItems,
  orders,
  outboxEvents,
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
  deleteCoupon,
  deleteProduct,
  deleteVariant,
  getActiveStorefrontProductBySlug,
  getLiveProductVariantStock,
  getOrderReceiptByNumber,
  listActiveStorefrontCatalog,
  placeGuestCodOrder,
  provisionTenantStore,
  quoteStorefrontCart,
  searchActiveStorefrontCatalog,
  seedDefaultDeliveryRules,
  updateProduct,
  verifyReceiptToken,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";

const TEST_RECEIPT_SECRET = "test-receipt-secret-key-at-least-32-chars-long";
const TEST_RECEIPT_SECRET_NEW =
  "rotated-receipt-secret-key-at-least-32-chars-long";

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

describe("Gate 3A Orders RLS, ON DELETE SET NULL, & Concurrency-Safe Guest COD Checkout", () => {
  let appPool: Pool;
  let migratorPool: Pool;
  let appDb: DbClient & { $client: Pool };
  let migratorDb: DbClient & { $client: Pool };

  const createdTenantIds: string[] = [];

  let tenantAId = "";
  let tenantBId = "";
  let catAId = "";
  let prodActiveId = "";
  let prodDraftId = "";
  let variantStock1Id = "";
  let variantBulkId = "";
  let variantDraftId = "";
  let variantBId = "";
  let couponMax1Id = "";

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

    appPool = createDbPool(appUrl, { max: 10, connectionTimeoutMillis: 2000 });
    migratorPool = createDbPool(migratorUrl, { max: 2 });
    appDb = createDbClient(appPool);
    migratorDb = createDbClient(migratorPool);

    const suffix = randomUUID().slice(0, 8);
    tenantAId = await provisionTenantStore(`ord-a-${suffix}`, appDb);
    tenantBId = await provisionTenantStore(`ord-b-${suffix}`, appDb);
    createdTenantIds.push(tenantAId, tenantBId);

    await withTenant(
      tenantAId,
      async (tx) => {
        await seedDefaultDeliveryRules(tx, tenantAId);
        const catA = await createCategory(tx, tenantAId, {
          slug: "panjabi",
          nameEn: "Panjabi",
          nameBn: "পাঞ্জাবি",
          sortOrder: 1,
        });
        catAId = catA.id;

        const prodActive = await createProduct(tx, tenantAId, {
          categoryId: catA.id,
          slug: "jamdani-panjabi",
          titleEn: "Jamdani Cotton Panjabi",
          titleBn: "জামদানি কটন পাঞ্জাবি",
          searchKeywords: "panjabi eid",
          descriptionEn: "Handcrafted Jamdani weave.",
          descriptionBn: "হাতের তৈরি জামদানি।",
          status: "active",
        });
        prodActiveId = prodActive.id;

        const v1 = await createVariant(tx, tenantAId, prodActive.id, {
          sku: `SKU-ONE-${suffix}`,
          title: "Ivory / L",
          optionsJson: { color_hex: "#FAF7F2", size: "L" },
          pricePaisa: 150_000,
          compareAtPaisa: 180_000,
          stockQty: 1,
        });
        variantStock1Id = v1.id;

        const vBulk = await createVariant(tx, tenantAId, prodActive.id, {
          sku: `SKU-BULK-${suffix}`,
          title: "Emerald / M",
          optionsJson: { color_hex: "#0F5D45", size: "M" },
          pricePaisa: 100_000,
          stockQty: 20,
        });
        variantBulkId = vBulk.id;

        await createProductMedia(tx, tenantAId, {
          productId: prodActive.id,
          variantId: v1.id,
          storageKey: `tenants/${tenantAId}/products/${randomUUID()}.webp`,
          altText: "Ivory Panjabi",
          sortOrder: 0,
        });
        await createProductMedia(tx, tenantAId, {
          productId: prodActive.id,
          variantId: vBulk.id,
          storageKey: `tenants/${tenantAId}/products/${randomUUID()}.webp`,
          altText: "Emerald Panjabi",
          sortOrder: 1,
        });

        await createVolumeBundle(tx, tenantAId, {
          productId: prodActive.id,
          minQty: 2,
          discountType: "fixed_paisa",
          discountValue: 10_000,
        });

        const prodDraft = await createProduct(tx, tenantAId, {
          categoryId: catA.id,
          slug: "draft-kurta",
          titleEn: "Draft Kurta",
          status: "draft",
        });
        prodDraftId = prodDraft.id;

        const vDraft = await createVariant(tx, tenantAId, prodDraft.id, {
          sku: `SKU-DRAFT-${suffix}`,
          title: "Default",
          pricePaisa: 90_000,
          stockQty: 10,
        });
        variantDraftId = vDraft.id;

        const cMax1 = await createCoupon(tx, tenantAId, {
          code: "ONCE10",
          discountType: "fixed_paisa",
          discountValue: 10_000,
          minOrderPaisa: 50_000,
          maxUses: 1,
          isActive: true,
        });
        couponMax1Id = cMax1.id;

        await createCoupon(tx, tenantAId, {
          code: "MIN5000",
          discountType: "fixed_paisa",
          discountValue: 20_000,
          minOrderPaisa: 500_000,
          isActive: true,
        });
      },
      { db: appDb },
    );

    await withTenant(
      tenantBId,
      async (tx) => {
        await seedDefaultDeliveryRules(tx, tenantBId);
        const catB = await createCategory(tx, tenantBId, {
          slug: "saree",
          nameEn: "Saree",
        });
        const prodB = await createProduct(tx, tenantBId, {
          categoryId: catB.id,
          slug: "muslin-saree",
          titleEn: "Muslin Saree",
          status: "active",
        });
        const vB = await createVariant(tx, tenantBId, prodB.id, {
          sku: `SKU-B-${suffix}`,
          title: "Standard",
          pricePaisa: 250_000,
          stockQty: 5,
        });
        variantBId = vB.id;
      },
      { db: appDb },
    );
  });

  afterAll(async () => {
    for (const tid of createdTenantIds) {
      if (!tid) continue;
      await migratorDb
        .delete(outboxEvents)
        .where(eq(outboxEvents.tenantId, tid));
      await migratorDb.delete(orderItems).where(eq(orderItems.tenantId, tid));
      await migratorDb.delete(orders).where(eq(orders.tenantId, tid));
      await migratorDb.delete(coupons).where(eq(coupons.tenantId, tid));
      await migratorDb
        .delete(volumeBundles)
        .where(eq(volumeBundles.tenantId, tid));
      await migratorDb
        .delete(productMedia)
        .where(eq(productMedia.tenantId, tid));
      await migratorDb
        .delete(productVariants)
        .where(eq(productVariants.tenantId, tid));
      await migratorDb.delete(products).where(eq(products.tenantId, tid));
      await migratorDb.delete(categories).where(eq(categories.tenantId, tid));
      await migratorDb
        .delete(deliveryRules)
        .where(eq(deliveryRules.tenantId, tid));
      await migratorDb.delete(tenants).where(eq(tenants.id, tid));
    }
    await appPool.end();
    await migratorPool.end();
  });

  it("enforces ENABLE + FORCE ROW LEVEL SECURITY and cross-tenant isolation on orders & order_items", async () => {
    const rlsCheck = await migratorDb.execute<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(sql`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname IN ('orders', 'order_items')
      ORDER BY relname ASC
    `);
    expect(rlsCheck.rows).toEqual([
      {
        relname: "order_items",
        relrowsecurity: true,
        relforcerowsecurity: true,
      },
      {
        relname: "orders",
        relrowsecurity: true,
        relforcerowsecurity: true,
      },
    ]);

    // Seed one order in Tenant B
    const bOrder = await placeGuestCodOrder(
      tenantBId,
      {
        lines: [{ variantId: variantBId, qty: 1 }],
        deliveryZone: "inside_dhaka",
        couponCode: null,
        idempotencyKey: randomUUID(),
        customerName: "Tenant B Buyer",
        customerPhone: "01711000001",
        deliveryAddress: "Dhanmondi 27, Dhaka",
        customerNote: "",
      },
      { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
    );
    expect(bOrder.created).toBe(true);

    // Unset app.tenant_id under haatghor_app -> 0 rows
    const unsetOrders = await appDb.select().from(orders);
    const unsetItems = await appDb.select().from(orderItems);
    expect(unsetOrders).toHaveLength(0);
    expect(unsetItems).toHaveLength(0);

    // Tenant A cannot see Tenant B's order or insert cross-tenant rows
    await withTenant(
      tenantAId,
      async (tx) => {
        const aOrders = await tx.select().from(orders);
        expect(aOrders.some((o) => o.id === bOrder.order.id)).toBe(false);

        let rlsInsertErr: string | undefined;
        try {
          await tx.insert(orders).values({
            tenantId: tenantBId,
            orderNumber: "HG-261208-0123456789",
            idempotencyKey: randomUUID(),
            payloadHash: "abc",
            receiptTokenHash: "def",
            customerName: "Cross Tenant",
            customerPhone: "01711000002",
            deliveryZone: "inside_dhaka",
            deliveryAddress: "Banani, Dhaka",
            subtotalPaisa: 1000,
            deliveryFeePaisa: 7000,
            totalPaisa: 8000,
          });
        } catch (err: unknown) {
          rlsInsertErr = extractPgErrorCode(err);
        }
        expect(rlsInsertErr).toBe("42501");
      },
      { db: appDb },
    );

    // Run cross-tenant FK test in a fresh transaction so the prior 42501 does not cause 25P02.
    await withTenant(
      tenantAId,
      async (tx) => {
        // Cross-tenant composite FK on order_items -> orders rejected with 23503
        let fkErr: string | undefined;
        try {
          await tx.insert(orderItems).values({
            tenantId: tenantAId,
            orderId: bOrder.order.id,
            productId: prodActiveId,
            variantId: variantStock1Id,
            productTitleEn: "Fake",
            variantTitle: "Fake",
            sku: "FAKE-1",
            unitPricePaisa: 1000,
            qty: 1,
            bundleDiscountPaisa: 0,
            lineTotalPaisa: 1000,
          });
        } catch (err: unknown) {
          fkErr = extractPgErrorCode(err);
        }
        expect(fkErr).toBe("23503");
      },
      { db: appDb },
    );
  });

  it("supports storefront catalog, search categorySlug filtering, live stock, and receipt verification", async () => {
    await withTenant(
      tenantAId,
      async (tx) => {
        const catalog = await listActiveStorefrontCatalog(tx, tenantAId);
        expect(catalog.categories).toHaveLength(1);
        expect(catalog.products).toHaveLength(1);
        const card = catalog.products[0];
        expect(card?.slug).toBe("jamdani-panjabi");
        expect(card?.minPricePaisa).toBe(100_000);
        expect(card?.maxPricePaisa).toBe(150_000);
        expect(card?.hasVolumeBundle).toBe(true);
        expect(card?.swatchHexes).toContain("#FAF7F2");
        expect(card?.swatchHexes).toContain("#0F5D45");
        expect("stockQty" in (card ?? {})).toBe(false);
        expect("descriptionEn" in (card ?? {})).toBe(false);

        const shortMatches = await searchActiveStorefrontCatalog(
          tx,
          tenantAId,
          { query: "", categorySlug: "panjabi" },
        );
        expect(shortMatches).toHaveLength(1);

        const shortMiss = await searchActiveStorefrontCatalog(tx, tenantAId, {
          query: "p",
          categorySlug: "missing-cat",
        });
        expect(shortMiss).toHaveLength(0);

        const trgmMatch = await searchActiveStorefrontCatalog(tx, tenantAId, {
          query: "jamdni",
          categorySlug: "panjabi",
        });
        expect(trgmMatch.map((p) => p.slug)).toContain("jamdani-panjabi");

        const detail = await getActiveStorefrontProductBySlug(
          tx,
          tenantAId,
          "jamdani-panjabi",
        );
        expect(detail).not.toBeNull();
        expect(detail?.variants).toHaveLength(2);
        expect("stockQty" in (detail?.variants[0] ?? {})).toBe(false);

        const draftDetail = await getActiveStorefrontProductBySlug(
          tx,
          tenantAId,
          "draft-kurta",
        );
        expect(draftDetail).toBeNull();

        const liveStock = await getLiveProductVariantStock(
          tx,
          tenantAId,
          prodActiveId,
        );
        expect(liveStock[variantStock1Id]).toBe(1);
        expect(liveStock[variantBulkId]).toBe(20);

        const quote = await quoteStorefrontCart(tx, tenantAId, {
          lines: [
            { variantId: variantBulkId, qty: 2 },
            { variantId: variantDraftId, qty: 1 },
          ],
          deliveryZone: "inside_dhaka",
          couponCode: "MIN5000",
        });
        expect(quote.canCheckout).toBe(false);
        expect(quote.lines[0]?.status).toBe("available");
        expect(quote.lines[1]?.status).toBe("unavailable");
        expect(quote.coupon).toEqual({
          status: "MIN_ORDER_NOT_MET",
          code: "MIN5000",
          discountPaisa: 0,
          minOrderPaisa: 500_000,
        });
      },
      { db: appDb },
    );
  });

  it("prevents oversell on concurrent last-1-stock checkout race", async () => {
    const settle = <T>(promise: Promise<T>) =>
      promise.then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      );

    const results = await Promise.all([
      settle(
        placeGuestCodOrder(
          tenantAId,
          {
            lines: [{ variantId: variantStock1Id, qty: 1 }],
            deliveryZone: "inside_dhaka",
            couponCode: null,
            idempotencyKey: randomUUID(),
            customerName: "Buyer One",
            customerPhone: "+8801711111111",
            deliveryAddress: "House 1, Road 2, Banani, Dhaka",
            customerNote: "",
          },
          { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
        ),
      ),
      settle(
        placeGuestCodOrder(
          tenantAId,
          {
            lines: [{ variantId: variantStock1Id, qty: 1 }],
            deliveryZone: "inside_dhaka",
            couponCode: null,
            idempotencyKey: randomUUID(),
            customerName: "Buyer Two",
            customerPhone: "01711222222",
            deliveryAddress: "House 3, Road 4, Gulshan, Dhaka",
            customerNote: "",
          },
          { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
        ),
      ),
    ]);

    const fulfilled = results.filter((r) => r.ok);
    const rejected = results.filter((r) => !r.ok);
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const err = rejected[0]?.error;
    expect(err).toBeInstanceOf(StorefrontAppError);
    expect((err as StorefrontAppError).code).toBe("INSUFFICIENT_STOCK");
    expect((err as StorefrontAppError).statusCode).toBe(409);

    const stockAfter = await withTenant(
      tenantAId,
      (tx) => getLiveProductVariantStock(tx, tenantAId, prodActiveId),
      { db: appDb },
    );
    expect(stockAfter[variantStock1Id]).toBe(0);
  });

  it("prevents over-redemption on concurrent max_uses = 1 coupon race", async () => {
    const settle = <T>(promise: Promise<T>) =>
      promise.then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      );

    const results = await Promise.all([
      settle(
        placeGuestCodOrder(
          tenantAId,
          {
            lines: [{ variantId: variantBulkId, qty: 1 }],
            deliveryZone: "inside_dhaka",
            couponCode: "ONCE10",
            idempotencyKey: randomUUID(),
            customerName: "Coupon Racer 1",
            customerPhone: "01711333333",
            deliveryAddress: "Mirpur 10, Dhaka",
            customerNote: "",
          },
          { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
        ),
      ),
      settle(
        placeGuestCodOrder(
          tenantAId,
          {
            lines: [{ variantId: variantBulkId, qty: 1 }],
            deliveryZone: "inside_dhaka",
            couponCode: "ONCE10",
            idempotencyKey: randomUUID(),
            customerName: "Coupon Racer 2",
            customerPhone: "01711444444",
            deliveryAddress: "Uttara Sector 7, Dhaka",
            customerNote: "",
          },
          { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
        ),
      ),
    ]);

    const fulfilled = results.filter((r) => r.ok);
    const rejected = results.filter((r) => !r.ok);
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const err = rejected[0]?.error;
    expect(err).toBeInstanceOf(StorefrontAppError);
    expect((err as StorefrontAppError).code).toBe("INVALID_OR_UNAVAILABLE");
    expect((err as StorefrontAppError).statusCode).toBe(409);

    const [couponAfter] = await withTenant(
      tenantAId,
      (tx) =>
        tx
          .select({ usedCount: coupons.usedCount })
          .from(coupons)
          .where(
            and(eq(coupons.tenantId, tenantAId), eq(coupons.id, couponMax1Id)),
          ),
      { db: appDb },
    );
    expect(couponAfter?.usedCount).toBe(1);
  });

  it("serializes concurrent identical idempotency_key retries on last-1-stock and rejects payload mismatch", async () => {
    // Create a fresh last-1-stock product + variant
    let raceVariantId = "";
    await withTenant(
      tenantAId,
      async (tx) => {
        const prod = await createProduct(tx, tenantAId, {
          categoryId: catAId,
          slug: "idemp-silk-panjabi",
          titleEn: "Idempotent Silk Panjabi",
          status: "active",
        });
        const v = await createVariant(tx, tenantAId, prod.id, {
          sku: `SKU-IDEMP-${randomUUID().slice(0, 6)}`,
          title: "Gold / M",
          pricePaisa: 120_000,
          stockQty: 1,
        });
        raceVariantId = v.id;
      },
      { db: appDb },
    );

    const sharedKey = randomUUID();
    const payload = {
      lines: [{ variantId: raceVariantId, qty: 1 }],
      deliveryZone: "sub_dhaka" as const,
      couponCode: null,
      idempotencyKey: sharedKey,
      customerName: "Retry Buyer",
      customerPhone: "01811555555",
      deliveryAddress: "Savar Bazar, Dhaka",
      customerNote: "Call before arrival",
    };

    const [resA, resB] = await Promise.all([
      placeGuestCodOrder(tenantAId, payload, {
        db: appDb,
        receiptTokenSecret: TEST_RECEIPT_SECRET,
      }),
      placeGuestCodOrder(tenantAId, payload, {
        db: appDb,
        receiptTokenSecret: TEST_RECEIPT_SECRET,
      }),
    ]);

    expect(resA.order.id).toBe(resB.order.id);
    expect(resA.order.orderNumber).toBe(resB.order.orderNumber);
    expect(resA.receiptToken).toBe(resB.receiptToken);
    expect([resA.created, resB.created].sort()).toEqual([false, true]);

    // Sequential retry under rotated secret with previousReceiptTokenSecret still works
    const rotatedRetry = await placeGuestCodOrder(tenantAId, payload, {
      db: appDb,
      receiptTokenSecret: TEST_RECEIPT_SECRET_NEW,
      previousReceiptTokenSecret: TEST_RECEIPT_SECRET,
    });
    expect(rotatedRetry.created).toBe(false);
    expect(rotatedRetry.receiptToken).toBe(resA.receiptToken);

    // Receipt lookup + constant-time verification
    const receipt = await withTenant(
      tenantAId,
      (tx) => getOrderReceiptByNumber(tx, tenantAId, resA.order.orderNumber),
      { db: appDb },
    );
    expect(receipt).not.toBeNull();
    expect(
      verifyReceiptToken(resA.receiptToken, receipt?.order.receiptTokenHash ?? ""),
    ).toBe(true);
    expect(
      verifyReceiptToken("tampered-token", receipt?.order.receiptTokenHash ?? ""),
    ).toBe(false);

    // Same idempotency_key with different payload -> 409 IDEMPOTENCY_CONFLICT
    let conflictErr: unknown;
    try {
      await placeGuestCodOrder(
        tenantAId,
        { ...payload, customerNote: "Different note" },
        { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
      );
    } catch (err: unknown) {
      conflictErr = err;
    }
    expect(conflictErr).toBeInstanceOf(StorefrontAppError);
    expect((conflictErr as StorefrontAppError).code).toBe(
      "IDEMPOTENCY_CONFLICT",
    );
    expect((conflictErr as StorefrontAppError).statusCode).toBe(409);
  });

  it("returns 409 PRODUCT_UNAVAILABLE, 422 DELIVERY_ZONE_UNAVAILABLE, 422 MIN_ORDER_NOT_MET, and 409 INVALID_OR_UNAVAILABLE", async () => {
    // 409 PRODUCT_UNAVAILABLE for draft product
    let draftErr: unknown;
    try {
      await placeGuestCodOrder(
        tenantAId,
        {
          lines: [{ variantId: variantDraftId, qty: 1 }],
          deliveryZone: "inside_dhaka",
          couponCode: null,
          idempotencyKey: randomUUID(),
          customerName: "Draft Tester",
          customerPhone: "01711666666",
          deliveryAddress: "Motijheel, Dhaka",
          customerNote: "",
        },
        { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
      );
    } catch (err: unknown) {
      draftErr = err;
    }
    expect(draftErr).toBeInstanceOf(StorefrontAppError);
    expect((draftErr as StorefrontAppError).code).toBe("PRODUCT_UNAVAILABLE");
    expect((draftErr as StorefrontAppError).statusCode).toBe(409);

    // Also test archived product -> 409 PRODUCT_UNAVAILABLE
    await withTenant(
      tenantAId,
      (tx) => updateProduct(tx, tenantAId, prodDraftId, { status: "archived" }),
      { db: appDb },
    );
    let archivedErr: unknown;
    try {
      await placeGuestCodOrder(
        tenantAId,
        {
          lines: [{ variantId: variantDraftId, qty: 1 }],
          deliveryZone: "inside_dhaka",
          couponCode: null,
          idempotencyKey: randomUUID(),
          customerName: "Archived Tester",
          customerPhone: "01711666667",
          deliveryAddress: "Motijheel, Dhaka",
          customerNote: "",
        },
        { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
      );
    } catch (err: unknown) {
      archivedErr = err;
    }
    expect((archivedErr as StorefrontAppError).code).toBe(
      "PRODUCT_UNAVAILABLE",
    );

    // 422 MIN_ORDER_NOT_MET for active coupon below min_order_paisa
    let minOrderErr: unknown;
    try {
      await placeGuestCodOrder(
        tenantAId,
        {
          lines: [{ variantId: variantBulkId, qty: 1 }],
          deliveryZone: "inside_dhaka",
          couponCode: "MIN5000",
          idempotencyKey: randomUUID(),
          customerName: "Min Order Tester",
          customerPhone: "01711777777",
          deliveryAddress: "Mohakhali, Dhaka",
          customerNote: "",
        },
        { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
      );
    } catch (err: unknown) {
      minOrderErr = err;
    }
    expect(minOrderErr).toBeInstanceOf(StorefrontAppError);
    expect((minOrderErr as StorefrontAppError).code).toBe("MIN_ORDER_NOT_MET");
    expect((minOrderErr as StorefrontAppError).statusCode).toBe(422);
    expect((minOrderErr as StorefrontAppError).minOrderPaisa).toBe(500_000);

    // 409 INVALID_OR_UNAVAILABLE for unknown coupon
    let badCouponErr: unknown;
    try {
      await placeGuestCodOrder(
        tenantAId,
        {
          lines: [{ variantId: variantBulkId, qty: 1 }],
          deliveryZone: "inside_dhaka",
          couponCode: "NOPE99",
          idempotencyKey: randomUUID(),
          customerName: "Bad Coupon Tester",
          customerPhone: "01711888888",
          deliveryAddress: "Mohakhali, Dhaka",
          customerNote: "",
        },
        { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
      );
    } catch (err: unknown) {
      badCouponErr = err;
    }
    expect((badCouponErr as StorefrontAppError).code).toBe(
      "INVALID_OR_UNAVAILABLE",
    );
    expect((badCouponErr as StorefrontAppError).statusCode).toBe(409);

    // 422 DELIVERY_ZONE_UNAVAILABLE when delivery rule is absent
    await migratorDb
      .delete(deliveryRules)
      .where(
        and(
          eq(deliveryRules.tenantId, tenantAId),
          eq(deliveryRules.zone, "outside_dhaka"),
        ),
      );
    let zoneErr: unknown;
    try {
      await placeGuestCodOrder(
        tenantAId,
        {
          lines: [{ variantId: variantBulkId, qty: 1 }],
          deliveryZone: "outside_dhaka",
          couponCode: null,
          idempotencyKey: randomUUID(),
          customerName: "Zone Tester",
          customerPhone: "01711999999",
          deliveryAddress: "Chattogram",
          customerNote: "",
        },
        { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
      );
    } catch (err: unknown) {
      zoneErr = err;
    }
    expect(zoneErr).toBeInstanceOf(StorefrontAppError);
    expect((zoneErr as StorefrontAppError).code).toBe(
      "DELIVERY_ZONE_UNAVAILABLE",
    );
    expect((zoneErr as StorefrontAppError).statusCode).toBe(422);
  });

  it("preserves order & order_items snapshots via ON DELETE SET NULL when deleting variant, parent product, and coupon", async () => {
    let snapProductId = "";
    let snapVariant1Id = "";
    let snapVariant2Id = "";
    let snapCouponId = "";

    await withTenant(
      tenantAId,
      async (tx) => {
        const prod = await createProduct(tx, tenantAId, {
          categoryId: catAId,
          slug: `snapshot-prod-${randomUUID().slice(0, 6)}`,
          titleEn: "Snapshot Heritage Saree",
          titleBn: "হেরিটেজ শাড়ি",
          status: "active",
        });
        snapProductId = prod.id;

        const v1 = await createVariant(tx, tenantAId, prod.id, {
          sku: `SNAP-1-${randomUUID().slice(0, 6)}`,
          title: "Red",
          pricePaisa: 200_000,
          stockQty: 5,
        });
        snapVariant1Id = v1.id;

        const v2 = await createVariant(tx, tenantAId, prod.id, {
          sku: `SNAP-2-${randomUUID().slice(0, 6)}`,
          title: "Blue",
          pricePaisa: 220_000,
          stockQty: 5,
        });
        snapVariant2Id = v2.id;

        const coupon = await createCoupon(tx, tenantAId, {
          code: `SNAP${randomUUID().slice(0, 4).toUpperCase()}`,
          discountType: "fixed_paisa",
          discountValue: 15_000,
          minOrderPaisa: 100_000,
          isActive: true,
        });
        snapCouponId = coupon.id;
      },
      { db: appDb },
    );

    const [couponRow] = await withTenant(
      tenantAId,
      (tx) =>
        tx
          .select()
          .from(coupons)
          .where(
            and(eq(coupons.tenantId, tenantAId), eq(coupons.id, snapCouponId)),
          ),
      { db: appDb },
    );

    const placed = await placeGuestCodOrder(
      tenantAId,
      {
        lines: [
          { variantId: snapVariant1Id, qty: 1 },
          { variantId: snapVariant2Id, qty: 1 },
        ],
        deliveryZone: "inside_dhaka",
        couponCode: couponRow?.code ?? null,
        idempotencyKey: randomUUID(),
        customerName: "Snapshot Buyer",
        customerPhone: "01712000000",
        deliveryAddress: "Baridhara, Dhaka",
        customerNote: "",
      },
      { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
    );

    // 1. Delete single variant (snapVariant1Id) -> item keeps snapshot, variantId becomes null, productId stays
    // 2. Delete coupon (snapCouponId) -> order keeps couponCode & couponDiscountPaisa, couponId becomes null
    // 3. Delete parent product (snapProductId) -> remaining item keeps snapshot, productId & variantId become null
    await withTenant(
      tenantAId,
      async (tx) => {
        expect(await deleteVariant(tx, tenantAId, snapVariant1Id)).toBe(true);
        expect(await deleteCoupon(tx, tenantAId, snapCouponId)).toBe(true);

        const afterVariantAndCouponDelete = await getOrderReceiptByNumber(
          tx,
          tenantAId,
          placed.order.orderNumber,
        );
        expect(afterVariantAndCouponDelete?.order.couponId).toBeNull();
        expect(afterVariantAndCouponDelete?.order.couponCode).toBe(
          couponRow?.code,
        );
        expect(afterVariantAndCouponDelete?.order.couponDiscountPaisa).toBe(
          15_000,
        );

        const item1 = afterVariantAndCouponDelete?.items.find(
          (i) => i.sku === placed.items.find((x) => x.variantId === snapVariant1Id)?.sku,
        );
        expect(item1?.variantId).toBeNull();
        expect(item1?.productId).toBe(snapProductId);
        expect(item1?.productTitleEn).toBe("Snapshot Heritage Saree");

        const prodDel = await deleteProduct(tx, tenantAId, snapProductId);
        expect(prodDel.deleted).toBe(true);

        const afterProductDelete = await getOrderReceiptByNumber(
          tx,
          tenantAId,
          placed.order.orderNumber,
        );
        expect(afterProductDelete).not.toBeNull();
        expect(afterProductDelete?.items).toHaveLength(2);
        for (const item of afterProductDelete?.items ?? []) {
          expect(item.productId).toBeNull();
          expect(item.variantId).toBeNull();
          expect(item.productTitleEn).toBe("Snapshot Heritage Saree");
          expect(item.productTitleBn).toBe("হেরিটেজ শাড়ি");
        }
      },
      { db: appDb },
    );
  });
});
