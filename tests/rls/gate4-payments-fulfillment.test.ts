import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq, sql } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppError, StorefrontAppError } from "@haatghor/shared";
import {
  createDbClient,
  createDbPool,
  type DbClient,
} from "@haatghor/db/client";
import {
  categories,
  coupons,
  deliveryRules,
  orderEvents,
  orderItems,
  orders,
  outboxEvents,
  products,
  productVariants,
  shipments,
  tenantCourierConfigs,
  tenantPaymentConfigs,
  tenants,
  user,
} from "@haatghor/db/schema";
import {
  applyCourierWebhookEvent,
  claimCourierDispatch,
  createCategory,
  createCoupon,
  createProduct,
  createVariant,
  deleteVariant,
  finalizeCourierDispatch,
  getOrderReceiptByNumber,
  placeGuestCodOrder,
  placeGuestManualMfsOrder,
  provisionTenantStore,
  seedDefaultDeliveryRules,
  transitionMerchantOrder,
  upsertTenantCourierConfig,
  upsertTenantPaymentConfig,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";

const TEST_RECEIPT_SECRET = "test-receipt-secret-key-at-least-32-chars-long";
const TEST_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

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

describe("Gate 4 PostgreSQL 18 RLS, Manual MFS, Null-Safe Restock & Courier Dispatch", () => {
  let appPool: Pool;
  let migratorPool: Pool;
  let appDb: DbClient;
  let migratorDb: DbClient;

  let tenantAId = "";
  let tenantBId = "";
  let actorUserId = "";
  let variantA1Id = "";
  let variantA2Id = "";
  let variantBId = "";
  let couponAId = "";
  const createdTenantIds: string[] = [];

  beforeAll(async () => {
    const repoRoot = resolve(import.meta.dirname, "../..");
    loadEnvFallback(resolve(repoRoot, ".env.local"));
    loadEnvFallback(resolve(repoRoot, ".env"));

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
    actorUserId = `g4-test-user-${suffix}`;
    await migratorDb.insert(user).values({
      id: actorUserId,
      name: "Gate 4 Test Manager",
      email: `g4-${suffix}@test.local`,
      emailVerified: true,
    });
    tenantAId = await provisionTenantStore(`g4-a-${suffix}`, appDb);
    tenantBId = await provisionTenantStore(`g4-b-${suffix}`, appDb);
    createdTenantIds.push(tenantAId, tenantBId);

    await withTenant(
      tenantAId,
      async (tx) => {
        await seedDefaultDeliveryRules(tx, tenantAId);
        await upsertTenantPaymentConfig(tx, tenantAId, {
          provider: "bkash",
          accountNumber: "01711000101",
          accountType: "personal",
          instructionsEn: "Send Money",
          instructionsBn: "সেন্ড মানি",
          isActive: true,
        });
        await upsertTenantCourierConfig(
          tx,
          tenantAId,
          {
            provider: "steadfast",
            apiKey: "sf-api-key-a-1234",
            secretKey: "sf-secret-key-a-5678",
            webhookSecret: "whsec-tenant-a-secret-9999",
            isActive: true,
          },
          { encryptionKey: TEST_ENCRYPTION_KEY },
        );

        const cat = await createCategory(tx, tenantAId, {
          slug: "panjabi",
          nameEn: "Panjabi",
        });
        const prod = await createProduct(tx, tenantAId, {
          categoryId: cat.id,
          slug: "cotton-panjabi",
          titleEn: "Cotton Panjabi",
          status: "active",
        });
        const v1 = await createVariant(tx, tenantAId, prod.id, {
          sku: `G4-A1-${suffix}`,
          title: "Medium",
          pricePaisa: 120_000,
          stockQty: 10,
        });
        const v2 = await createVariant(tx, tenantAId, prod.id, {
          sku: `G4-A2-${suffix}`,
          title: "Large",
          pricePaisa: 130_000,
          stockQty: 10,
        });
        variantA1Id = v1.id;
        variantA2Id = v2.id;

        const coupon = await createCoupon(tx, tenantAId, {
          code: "GATE4SAVE",
          discountType: "fixed_paisa",
          discountValue: 10_000,
          minOrderPaisa: 50_000,
          maxUses: 5,
          isActive: true,
        });
        couponAId = coupon.id;
      },
      { db: appDb },
    );

    await withTenant(
      tenantBId,
      async (tx) => {
        await seedDefaultDeliveryRules(tx, tenantBId);
        const cat = await createCategory(tx, tenantBId, {
          slug: "saree",
          nameEn: "Saree",
        });
        const prod = await createProduct(tx, tenantBId, {
          categoryId: cat.id,
          slug: "silk-saree",
          titleEn: "Silk Saree",
          status: "active",
        });
        const v = await createVariant(tx, tenantBId, prod.id, {
          sku: `G4-B-${suffix}`,
          title: "Standard",
          pricePaisa: 200_000,
          stockQty: 5,
        });
        variantBId = v.id;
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
      await migratorDb.delete(orderEvents).where(eq(orderEvents.tenantId, tid));
      await migratorDb.delete(shipments).where(eq(shipments.tenantId, tid));
      await migratorDb.delete(orderItems).where(eq(orderItems.tenantId, tid));
      await migratorDb.delete(orders).where(eq(orders.tenantId, tid));
      await migratorDb
        .delete(tenantCourierConfigs)
        .where(eq(tenantCourierConfigs.tenantId, tid));
      await migratorDb
        .delete(tenantPaymentConfigs)
        .where(eq(tenantPaymentConfigs.tenantId, tid));
      await migratorDb.delete(coupons).where(eq(coupons.tenantId, tid));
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
    if (actorUserId) {
      await migratorDb.delete(user).where(eq(user.id, actorUserId));
    }
    await appPool.end();
    await migratorPool.end();
  });

  it("enforces FORCE RLS on all 4 new tables and revokes UPDATE/DELETE on order_events", async () => {
    const rlsCheck = await migratorDb.execute<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(sql`
      SELECT relname, relrowsecurity, relforcerowsecurity
      FROM pg_class
      WHERE relname IN (
        'tenant_payment_configs',
        'tenant_courier_configs',
        'shipments',
        'order_events'
      )
      ORDER BY relname ASC
    `);

    expect(rlsCheck.rows).toHaveLength(4);
    for (const row of rlsCheck.rows) {
      expect(row.relrowsecurity).toBe(true);
      expect(row.relforcerowsecurity).toBe(true);
    }

    const crossTenantPayment = await withTenant(
      tenantBId,
      (tx) =>
        tx
          .select()
          .from(tenantPaymentConfigs)
          .where(eq(tenantPaymentConfigs.tenantId, tenantAId)),
      { db: appDb },
    );
    expect(crossTenantPayment).toHaveLength(0);

    const crossTenantCourier = await withTenant(
      tenantBId,
      (tx) =>
        tx
          .select()
          .from(tenantCourierConfigs)
          .where(eq(tenantCourierConfigs.tenantId, tenantAId)),
      { db: appDb },
    );
    expect(crossTenantCourier).toHaveLength(0);

    const seededCod = await placeGuestCodOrder(
      tenantAId,
      {
        lines: [{ variantId: variantA1Id, qty: 1 }],
        deliveryZone: "inside_dhaka",
        couponCode: null,
        idempotencyKey: randomUUID(),
        customerName: "RLS Event Guard",
        customerPhone: "01710000001",
        deliveryAddress: "Dhanmondi, Dhaka",
        customerNote: "",
      },
      { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
    );

    await expect(
      withTenant(
        tenantAId,
        (tx) =>
          tx
            .delete(orderEvents)
            .where(eq(orderEvents.orderId, seededCod.order.id)),
        { db: appDb },
      ),
    ).rejects.toSatisfy(
      (err: unknown) => extractPgErrorCode(err) === "42501",
    );

    await expect(
      withTenant(
        tenantAId,
        (tx) =>
          tx
            .update(orderEvents)
            .set({ eventType: "tampered" })
            .where(eq(orderEvents.orderId, seededCod.order.id)),
        { db: appDb },
      ),
    ).rejects.toSatisfy(
      (err: unknown) => extractPgErrorCode(err) === "42501",
    );
  });

  it("enforces concurrent < 3 pending MFS cap (429 PENDING_MFS_LIMIT) and duplicate TrxID retry rules", async () => {
    const capPhone = "01799001122";
    const attempts = await Promise.allSettled([
      placeGuestManualMfsOrder(
        tenantAId,
        {
          lines: [{ variantId: variantA1Id, qty: 1 }],
          deliveryZone: "inside_dhaka",
          couponCode: null,
          idempotencyKey: randomUUID(),
          customerName: "Cap User 1",
          customerPhone: capPhone,
          deliveryAddress: "Mirpur, Dhaka",
          customerNote: "",
          mfsProvider: "bkash",
          mfsTrxId: "CAPTRX0001",
          mfsSenderPhone: capPhone,
        },
        { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
      ),
      placeGuestManualMfsOrder(
        tenantAId,
        {
          lines: [{ variantId: variantA1Id, qty: 1 }],
          deliveryZone: "inside_dhaka",
          couponCode: null,
          idempotencyKey: randomUUID(),
          customerName: "Cap User 2",
          customerPhone: capPhone,
          deliveryAddress: "Mirpur, Dhaka",
          customerNote: "",
          mfsProvider: "bkash",
          mfsTrxId: "CAPTRX0002",
          mfsSenderPhone: capPhone,
        },
        { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
      ),
      placeGuestManualMfsOrder(
        tenantAId,
        {
          lines: [{ variantId: variantA1Id, qty: 1 }],
          deliveryZone: "inside_dhaka",
          couponCode: null,
          idempotencyKey: randomUUID(),
          customerName: "Cap User 3",
          customerPhone: capPhone,
          deliveryAddress: "Mirpur, Dhaka",
          customerNote: "",
          mfsProvider: "bkash",
          mfsTrxId: "CAPTRX0003",
          mfsSenderPhone: capPhone,
        },
        { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
      ),
      placeGuestManualMfsOrder(
        tenantAId,
        {
          lines: [{ variantId: variantA1Id, qty: 1 }],
          deliveryZone: "inside_dhaka",
          couponCode: null,
          idempotencyKey: randomUUID(),
          customerName: "Cap User 4",
          customerPhone: capPhone,
          deliveryAddress: "Mirpur, Dhaka",
          customerNote: "",
          mfsProvider: "bkash",
          mfsTrxId: "CAPTRX0004",
          mfsSenderPhone: capPhone,
        },
        { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
      ),
    ]);

    const fulfilled = attempts.filter(
      (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof placeGuestManualMfsOrder>>> =>
        r.status === "fulfilled",
    );
    const rejected = attempts.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );

    expect(fulfilled).toHaveLength(3);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(StorefrontAppError);
    expect((rejected[0]?.reason as StorefrontAppError).code).toBe(
      "PENDING_MFS_LIMIT",
    );
    expect((rejected[0]?.reason as StorefrontAppError).statusCode).toBe(429);

    // Duplicate active TrxID returns 409 DUPLICATE_MFS_TRX_ID
    await expect(
      placeGuestManualMfsOrder(
        tenantAId,
        {
          lines: [{ variantId: variantA1Id, qty: 1 }],
          deliveryZone: "inside_dhaka",
          couponCode: null,
          idempotencyKey: randomUUID(),
          customerName: "Duplicate Trx",
          customerPhone: "01788001122",
          deliveryAddress: "Uttara, Dhaka",
          customerNote: "",
          mfsProvider: "bkash",
          mfsTrxId: "captrx0001",
          mfsSenderPhone: "01788001122",
        },
        { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof StorefrontAppError &&
        err.code === "DUPLICATE_MFS_TRX_ID" &&
        err.statusCode === 409,
    );

    // Rejecting order #1 releases CAPTRX0001 so buyer can retry with CAPTRX0001
    const firstOrderId = fulfilled[0]?.value.order.id;
    if (!firstOrderId) {
      throw new Error("Missing first order id");
    }

    await withTenant(
      tenantAId,
      (tx) =>
        transitionMerchantOrder(tx, tenantAId, firstOrderId, {
          action: "reject_mfs",
          role: "manager",
          actorUserId,
          reason: "Typo retry",
        }),
      { db: appDb },
    );

    const retried = await placeGuestManualMfsOrder(
      tenantAId,
      {
        lines: [{ variantId: variantA1Id, qty: 1 }],
        deliveryZone: "inside_dhaka",
        couponCode: null,
        idempotencyKey: randomUUID(),
        customerName: "Retried User",
        customerPhone: capPhone,
        deliveryAddress: "Mirpur, Dhaka",
        customerNote: "",
        mfsProvider: "bkash",
        mfsTrxId: "CAPTRX0001",
        mfsSenderPhone: capPhone,
      },
      { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
    );
    expect(retried.created).toBe(true);
    expect(retried.order.mfsReceiverNumber).toBe("01711000101");
  });

  it("handles concurrent double-restock idempotently and skips ON DELETE SET NULL deleted variants", async () => {
    // Create MFS order with variantA2Id + couponAId
    const mfsOrder = await placeGuestManualMfsOrder(
      tenantAId,
      {
        lines: [{ variantId: variantA2Id, qty: 2 }],
        deliveryZone: "inside_dhaka",
        couponCode: "GATE4SAVE",
        idempotencyKey: randomUUID(),
        customerName: "Restock Null Test",
        customerPhone: "01755009988",
        deliveryAddress: "Banani, Dhaka",
        customerNote: "",
        mfsProvider: "bkash",
        mfsTrxId: "RSTKNULL01",
        mfsSenderPhone: "01755009988",
      },
      { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
    );

    // Delete variantA2Id before rejecting so order_items.variant_id becomes NULL via ON DELETE SET NULL
    await withTenant(
      tenantAId,
      (tx) => deleteVariant(tx, tenantAId, variantA2Id),
      { db: appDb },
    );

    // Concurrent reject_mfs attempts: exactly 1 succeeds and 1 fails cleanly
    const results = await Promise.allSettled([
      withTenant(
        tenantAId,
        (tx) =>
          transitionMerchantOrder(tx, tenantAId, mfsOrder.order.id, {
            action: "reject_mfs",
            role: "manager",
            actorUserId,
          }),
        { db: appDb },
      ),
      withTenant(
        tenantAId,
        (tx) =>
          transitionMerchantOrder(tx, tenantAId, mfsOrder.order.id, {
            action: "reject_mfs",
            role: "manager",
            actorUserId,
          }),
        { db: appDb },
      ),
    ]);

    const okResults = results.filter((r) => r.status === "fulfilled");
    const errResults = results.filter((r) => r.status === "rejected");
    expect(okResults).toHaveLength(1);
    expect(errResults).toHaveLength(1);

    if (okResults[0]?.status === "fulfilled") {
      expect(okResults[0].value.skippedDeletedItems).toHaveLength(1);
      expect(okResults[0].value.restockedItems).toHaveLength(0);
    }

    const [couponAfter] = await withTenant(
      tenantAId,
      (tx) =>
        tx
          .select({ usedCount: coupons.usedCount })
          .from(coupons)
          .where(and(eq(coupons.tenantId, tenantAId), eq(coupons.id, couponAId))),
      { db: appDb },
    );
    expect(couponAfter?.usedCount).toBe(0);
  });

  it("blocks cancel during active dispatch lease and reconciles webhooks with orders -> shipments lock order", async () => {
    const codOrder = await placeGuestCodOrder(
      tenantAId,
      {
        lines: [{ variantId: variantA1Id, qty: 1 }],
        deliveryZone: "inside_dhaka",
        couponCode: null,
        idempotencyKey: randomUUID(),
        customerName: "Dispatch Buyer",
        customerPhone: "01744001122",
        deliveryAddress: "Gulshan 2, Dhaka",
        customerNote: "",
      },
      { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
    );

    await withTenant(
      tenantAId,
      async (tx) => {
        await transitionMerchantOrder(tx, tenantAId, codOrder.order.id, {
          action: "confirm",
          role: "manager",
          actorUserId,
        });
        await transitionMerchantOrder(tx, tenantAId, codOrder.order.id, {
          action: "pack",
          role: "packer",
          actorUserId,
        });
      },
      { db: appDb },
    );

    const claim = await withTenant(
      tenantAId,
      (tx) =>
        claimCourierDispatch(tx, tenantAId, codOrder.order.id, {
          encryptionKey: TEST_ENCRYPTION_KEY,
        }),
      { db: appDb },
    );

    // While 'dispatching' lease is active, Cancel & Restock is blocked with 409 SHIPMENT_ALREADY_ACTIVE
    await expect(
      withTenant(
        tenantAId,
        (tx) =>
          transitionMerchantOrder(tx, tenantAId, codOrder.order.id, {
            action: "cancel",
            role: "manager",
            actorUserId,
          }),
        { db: appDb },
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AppError &&
        err.code === "SHIPMENT_ALREADY_ACTIVE" &&
        err.statusCode === 409,
    );

    await withTenant(
      tenantAId,
      (tx) =>
        finalizeCourierDispatch(tx, tenantAId, {
          orderId: codOrder.order.id,
          shipmentId: claim.shipmentId,
          leaseToken: claim.leaseToken,
          consignmentId: "778899",
          trackingCode: "SF-778899",
          remoteStatus: "in_review",
          rawPayload: { consignment_id: 778899 },
          actorUserId,
        }),
      { db: appDb },
    );

    const receipt = await withTenant(
      tenantAId,
      (tx) => getOrderReceiptByNumber(tx, tenantAId, codOrder.order.orderNumber),
      { db: appDb },
    );
    expect(receipt?.trackingCode).toBe("SF-778899");
    expect(receipt?.shipmentStatus).toBe("in_review");

    const deliveredWebhook = await withTenant(
      tenantAId,
      (tx) =>
        applyCourierWebhookEvent(tx, tenantAId, {
          provider: "steadfast",
          consignmentId: "778899",
          invoice: codOrder.order.orderNumber,
          nextStatus: "delivered",
          rawStatus: "delivered",
          trackingMessage: "Delivered",
          rawPayload: { status: "delivered" },
        }),
      { db: appDb },
    );
    expect(deliveredWebhook.updated).toBe(true);

    // Stale regression (in_transit after delivered) is ignored idempotently
    const staleWebhook = await withTenant(
      tenantAId,
      (tx) =>
        applyCourierWebhookEvent(tx, tenantAId, {
          provider: "steadfast",
          consignmentId: "778899",
          invoice: codOrder.order.orderNumber,
          nextStatus: "in_transit",
          rawStatus: "in_transit",
          trackingMessage: "Old",
          rawPayload: { status: "in_transit" },
        }),
      { db: appDb },
    );
    expect(staleWebhook.updated).toBe(false);

    // Mark COD Paid transitions delivered unpaid COD -> paid
    const paidResult = await withTenant(
      tenantAId,
      (tx) =>
        transitionMerchantOrder(tx, tenantAId, codOrder.order.id, {
          action: "mark_cod_paid",
          role: "manager",
          actorUserId,
        }),
      { db: appDb },
    );
    expect(paidResult.order.paymentStatus).toBe("paid");

    // ৳0 order rejects manual_mfs with 422 ZERO_TOTAL_MFS_FORBIDDEN
    await withTenant(
      tenantAId,
      async (tx) => {
        await createCoupon(tx, tenantAId, {
          code: "FREE100",
          discountType: "percent_bps",
          discountValue: 10_000,
          minOrderPaisa: 0,
          isActive: true,
        });
        await tx
          .update(deliveryRules)
          .set({ feePaisa: 0 })
          .where(
            and(
              eq(deliveryRules.tenantId, tenantAId),
              eq(deliveryRules.zone, "sub_dhaka"),
            ),
          );
      },
      { db: appDb },
    );

    await expect(
      placeGuestManualMfsOrder(
        tenantAId,
        {
          lines: [{ variantId: variantA1Id, qty: 1 }],
          deliveryZone: "sub_dhaka",
          couponCode: "FREE100",
          idempotencyKey: randomUUID(),
          customerName: "Zero MFS",
          customerPhone: "01733001122",
          deliveryAddress: "Savar, Dhaka",
          customerNote: "",
          mfsProvider: "bkash",
          mfsTrxId: "ZEROTRX001",
          mfsSenderPhone: "01733001122",
        },
        { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof StorefrontAppError &&
        err.code === "ZERO_TOTAL_MFS_FORBIDDEN" &&
        err.statusCode === 422,
    );

    expect(variantBId).toBeTruthy();
  });
});
