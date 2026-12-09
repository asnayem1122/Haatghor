import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  OUTBOX_MEDIA_EVENT_TYPES,
  OUTBOX_STANDARD_EVENT_TYPES,
} from "@haatghor/shared";
import {
  createDbClient,
  createDbPool,
  type DbClient,
} from "@haatghor/db/client";
import {
  categories,
  deliveryRules,
  invitation,
  member,
  orderEvents,
  orderItems,
  orders,
  organization,
  outboxEvents,
  productMedia,
  products,
  productVariants,
  shipments,
  tenantCourierConfigs,
  tenantGatewayConfigs,
  tenantPaymentConfigs,
  tenantProfiles,
  tenants,
  user,
} from "@haatghor/db/schema";
import {
  applyCourierTrackingSync,
  applyCourierWebhookEvent,
  applySslCommerzValidation,
  claimCourierDispatch,
  claimPendingOutboxEventsByTypes,
  createCategory,
  createProduct,
  createProductMedia,
  createVariant,
  enqueueOutboxEvent,
  finalizeCourierDispatch,
  getOrderNotificationContext,
  getOwnerEmailForTenant,
  getPendingInvitationNotificationContext,
  getProductMediaForOptimization,
  getTenantIdByOrganizationId,
  markProductMediaFailed,
  markProductMediaOptimizedCas,
  placeGuestByogOrder,
  placeGuestCodOrder,
  placeGuestManualMfsOrder,
  pruneOldOutboxEvents,
  rescheduleOrDeadLetterOutboxEvent,
  seedDefaultDeliveryRules,
  transitionMerchantOrder,
  upsertTenantCourierConfig,
  upsertTenantGatewayConfig,
  upsertTenantPaymentConfig,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";

const TEST_RECEIPT_SECRET = "test-receipt-secret-key-at-least-32-chars-long";
const TEST_PAYMENT_KEY =
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
const TEST_COURIER_KEY =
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

describe("Gate 6 PostgreSQL 18 RLS, Media CAS, Lane Claiming, Pruning RPC & Notification Triggers", () => {
  let appPool: Pool;
  let migratorPool: Pool;
  let appDb: DbClient;
  let migratorDb: DbClient;

  let tenantAId = "";
  let tenantBId = "";
  let productAId = "";
  let variantAId = "";
  let orgAId = "";
  let orgBId = "";
  let ownerA1Id = "";
  let ownerA2Id = "";
  let ownerB1Id = "";
  let courierConfigAId = "";
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];
  const createdOrgIds: string[] = [];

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

    const [tA] = await migratorDb
      .insert(tenants)
      .values({ slug: `g6-a-${suffix}`, status: "active" })
      .returning();
    const [tB] = await migratorDb
      .insert(tenants)
      .values({ slug: `g6-b-${suffix}`, status: "active" })
      .returning();
    if (!tA || !tB) {
      throw new Error("Failed to seed Gate 6 test tenants.");
    }
    tenantAId = tA.id;
    tenantBId = tB.id;
    createdTenantIds.push(tenantAId, tenantBId);

    await migratorDb.insert(tenantProfiles).values([
      { tenantId: tenantAId, displayName: "Kalam Gate 6" },
      { tenantId: tenantBId, displayName: "Rodela Gate 6" },
    ]);

    ownerA1Id = `g6-owner-a1-${suffix}`;
    ownerA2Id = `g6-owner-a2-${suffix}`;
    ownerB1Id = `g6-owner-b1-${suffix}`;
    createdUserIds.push(ownerA1Id, ownerA2Id, ownerB1Id);

    await migratorDb.insert(user).values([
      {
        id: ownerA1Id,
        name: "Earliest Owner A",
        email: `owner-a1-${suffix}@test.local`,
        emailVerified: true,
      },
      {
        id: ownerA2Id,
        name: "Second Owner A",
        email: `owner-a2-${suffix}@test.local`,
        emailVerified: true,
      },
      {
        id: ownerB1Id,
        name: "Owner B",
        email: `owner-b1-${suffix}@test.local`,
        emailVerified: true,
      },
    ]);

    orgAId = `g6-org-a-${suffix}`;
    orgBId = `g6-org-b-${suffix}`;
    createdOrgIds.push(orgAId, orgBId);

    await migratorDb.insert(organization).values([
      {
        id: orgAId,
        name: "Kalam Org",
        slug: `kalam-org-${suffix}`,
        tenantId: tenantAId,
      },
      {
        id: orgBId,
        name: "Rodela Org",
        slug: `rodela-org-${suffix}`,
        tenantId: tenantBId,
      },
    ]);

    const t1 = new Date(Date.now() - 120_000);
    const t2 = new Date(Date.now() - 60_000);
    await migratorDb.insert(member).values([
      {
        id: `g6-mem-a2-${suffix}`,
        organizationId: orgAId,
        userId: ownerA2Id,
        role: "owner",
        createdAt: t2,
      },
      {
        id: `g6-mem-a1-${suffix}`,
        organizationId: orgAId,
        userId: ownerA1Id,
        role: "owner",
        createdAt: t1,
      },
      {
        id: `g6-mem-b1-${suffix}`,
        organizationId: orgBId,
        userId: ownerB1Id,
        role: "owner",
        createdAt: t1,
      },
    ]);

    await withTenant(
      tenantAId,
      async (tx) => {
        await seedDefaultDeliveryRules(tx, tenantAId);
        await upsertTenantPaymentConfig(tx, tenantAId, {
          provider: "bkash",
          accountNumber: "01711000011",
          accountType: "merchant",
          instructionsEn: "Send Money",
          instructionsBn: "সেন্ড মানি",
          isActive: true,
        });
        await upsertTenantGatewayConfig(
          tx,
          tenantAId,
          {
            provider: "sslcommerz",
            storeId: "g6_store_id",
            storePasswd: "g6_store_passwd",
            isSandbox: true,
            isActive: true,
          },
          { encryptionKey: TEST_PAYMENT_KEY },
        );
        await upsertTenantCourierConfig(
          tx,
          tenantAId,
          {
            provider: "steadfast",
            apiKey: "steadfast_api_key_1234",
            secretKey: "steadfast_secret_key_5678",
            webhookSecret: "steadfast_webhook_secret_9999",
            isActive: true,
          },
          { encryptionKey: TEST_COURIER_KEY },
        );

        const [courierRow] = await tx
          .select({ id: tenantCourierConfigs.id })
          .from(tenantCourierConfigs)
          .where(eq(tenantCourierConfigs.tenantId, tenantAId))
          .limit(1);
        courierConfigAId = courierRow?.id ?? "";

        const cat = await createCategory(tx, tenantAId, {
          slug: "gate6-cat",
          nameEn: "Gate 6 Cat",
        });
        const prod = await createProduct(tx, tenantAId, {
          categoryId: cat.id,
          slug: "gate6-product",
          titleEn: "Gate 6 Jamdani",
          status: "active",
        });
        productAId = prod.id;
        const v1 = await createVariant(tx, tenantAId, prod.id, {
          sku: `G6-SKU-${suffix}`,
          title: "Standard",
          pricePaisa: 120_000,
          stockQty: 50,
        });
        variantAId = v1.id;
      },
      { db: appDb },
    );
  });

  afterAll(async () => {
    for (const orgId of createdOrgIds) {
      if (!orgId) continue;
      await migratorDb
        .delete(invitation)
        .where(eq(invitation.organizationId, orgId));
      await migratorDb.delete(member).where(eq(member.organizationId, orgId));
      await migratorDb.delete(organization).where(eq(organization.id, orgId));
    }

    for (const tid of createdTenantIds) {
      if (!tid) continue;
      await migratorDb.delete(outboxEvents).where(eq(outboxEvents.tenantId, tid));
      await migratorDb.delete(orderEvents).where(eq(orderEvents.tenantId, tid));
      await migratorDb.delete(shipments).where(eq(shipments.tenantId, tid));
      await migratorDb.delete(orderItems).where(eq(orderItems.tenantId, tid));
      await migratorDb.delete(orders).where(eq(orders.tenantId, tid));
      await migratorDb
        .delete(tenantGatewayConfigs)
        .where(eq(tenantGatewayConfigs.tenantId, tid));
      await migratorDb
        .delete(tenantPaymentConfigs)
        .where(eq(tenantPaymentConfigs.tenantId, tid));
      await migratorDb
        .delete(tenantCourierConfigs)
        .where(eq(tenantCourierConfigs.tenantId, tid));
      await migratorDb.delete(productMedia).where(eq(productMedia.tenantId, tid));
      await migratorDb
        .delete(productVariants)
        .where(eq(productVariants.tenantId, tid));
      await migratorDb.delete(products).where(eq(products.tenantId, tid));
      await migratorDb.delete(categories).where(eq(categories.tenantId, tid));
      await migratorDb
        .delete(deliveryRules)
        .where(eq(deliveryRules.tenantId, tid));
      await migratorDb
        .delete(tenantProfiles)
        .where(eq(tenantProfiles.tenantId, tid));
      await migratorDb.delete(tenants).where(eq(tenants.id, tid));
    }

    for (const uid of createdUserIds) {
      if (!uid) continue;
      await migratorDb.delete(user).where(eq(user.id, uid));
    }

    await appPool.end();
    await migratorPool.end();
  });

  it("enforces product_media.media_status CHECK constraint and CAS guards", async () => {
    const rawKey = `tenants/${tenantAId}/products/${randomUUID()}.jpg`;
    const webpKey = `tenants/${tenantAId}/products/${randomUUID()}.webp`;
    let mediaId = "";

    await withTenant(
      tenantAId,
      async (tx) => {
        const created = await createProductMedia(tx, tenantAId, {
          productId: productAId,
          storageKey: rawKey,
          altText: "Test photo",
          sortOrder: 0,
        });
        expect(created).not.toBeNull();
        if (!created) return;
        mediaId = created.id;
        expect(created.mediaStatus).toBe("raw");

        const loaded = await getProductMediaForOptimization(
          tx,
          tenantAId,
          mediaId,
        );
        expect(loaded?.storageKey).toBe(rawKey);
      },
      { db: appDb },
    );

    // Invalid media_status rejected by PG CHECK constraint (23514)
    await expect(
      migratorDb
        .update(productMedia)
        .set({ mediaStatus: "invalid_state" })
        .where(eq(productMedia.id, mediaId)),
    ).rejects.toSatisfy((err: unknown) => extractPgErrorCode(err) === "23514");

    // CAS mismatch on rawStorageKey returns null
    await withTenant(
      tenantAId,
      async (tx) => {
        const wrongKeySwap = await markProductMediaOptimizedCas(tx, tenantAId, {
          mediaId,
          rawStorageKey: `tenants/${tenantAId}/products/${randomUUID()}.jpg`,
          newStorageKey: webpKey,
        });
        expect(wrongKeySwap).toBeNull();

        // Valid CAS swap raw -> optimized succeeds once, second concurrent swap returns null
        const swapped = await markProductMediaOptimizedCas(tx, tenantAId, {
          mediaId,
          rawStorageKey: rawKey,
          newStorageKey: webpKey,
        });
        expect(swapped?.mediaStatus).toBe("optimized");
        expect(swapped?.storageKey).toBe(webpKey);

        const secondSwap = await markProductMediaOptimizedCas(tx, tenantAId, {
          mediaId,
          rawStorageKey: rawKey,
          newStorageKey: `tenants/${tenantAId}/products/${randomUUID()}.webp`,
        });
        expect(secondSwap).toBeNull();
      },
      { db: appDb },
    );

    // Failed fallback keeps raw storage_key intact and prevents subsequent optimization
    const failedRawKey = `tenants/${tenantAId}/products/${randomUUID()}.png`;
    await withTenant(
      tenantAId,
      async (tx) => {
        const created2 = await createProductMedia(tx, tenantAId, {
          productId: productAId,
          storageKey: failedRawKey,
        });
        expect(created2).not.toBeNull();
        if (!created2) return;

        const failedRow = await markProductMediaFailed(tx, tenantAId, {
          mediaId: created2.id,
          rawStorageKey: failedRawKey,
        });
        expect(failedRow?.mediaStatus).toBe("failed");
        expect(failedRow?.storageKey).toBe(failedRawKey);

        const optimizeAfterFail = await markProductMediaOptimizedCas(
          tx,
          tenantAId,
          {
            mediaId: created2.id,
            rawStorageKey: failedRawKey,
            newStorageKey: `tenants/${tenantAId}/products/${randomUUID()}.webp`,
          },
        );
        expect(optimizeAfterFail).toBeNull();
      },
      { db: appDb },
    );
  });

  it("supports forceDeadLetter on attempt 1, lane-aware claiming, and prune_old_outbox_events retention floors", async () => {
    let mediaEventId = "";
    let standardEventId = "";

    await withTenant(
      tenantAId,
      async (tx) => {
        const mEvt = await enqueueOutboxEvent(tx, tenantAId, {
          eventType: "media.product.optimize",
          dedupeKey: `media:test:${randomUUID()}`,
          payload: {
            mediaId: randomUUID(),
            rawStorageKey: `tenants/${tenantAId}/products/${randomUUID()}.jpg`,
          },
        });
        mediaEventId = mEvt.id;

        const sEvt = await enqueueOutboxEvent(tx, tenantAId, {
          eventType: "notification.order.placed",
          dedupeKey: `notify:test:${randomUUID()}`,
          payload: { orderId: randomUUID() },
          maxAttempts: 5,
        });
        standardEventId = sEvt.id;
      },
      { db: appDb },
    );

    // Media lane claims ONLY media.product.optimize
    const mediaClaimed = await claimPendingOutboxEventsByTypes(
      10,
      120,
      OUTBOX_MEDIA_EVENT_TYPES,
      { db: appDb },
    );
    expect(mediaClaimed.some((e) => e.id === mediaEventId)).toBe(true);
    expect(mediaClaimed.some((e) => e.id === standardEventId)).toBe(false);

    // Standard lane claims ONLY non-media event types
    const stdClaimed = await claimPendingOutboxEventsByTypes(
      10,
      60,
      OUTBOX_STANDARD_EVENT_TYPES,
      { db: appDb },
    );
    const stdMatch = stdClaimed.find((e) => e.id === standardEventId);
    expect(stdMatch).toBeDefined();
    expect(stdClaimed.some((e) => e.id === mediaEventId)).toBe(false);

    if (stdMatch) {
      await withTenant(
        tenantAId,
        async (tx) => {
          const dlq = await rescheduleOrDeadLetterOutboxEvent(
            tx,
            tenantAId,
            stdMatch.id,
            stdMatch.leaseToken,
            "Permanent 4005 invalid MSISDN",
            { forceDeadLetter: true },
          );
          expect(dlq).toEqual({ status: "dead_letter", attempts: 1 });
        },
        { db: appDb },
      );
    }

    // Seed aged completed & dead_letter rows via migratorDb
    const nowMs = Date.now();
    const dayMs = 86_400_000;
    const [oldCompleted] = await migratorDb
      .insert(outboxEvents)
      .values({
        tenantId: tenantAId,
        eventType: "domain.host_cache.invalidate",
        payloadJson: { hostname: "old.example.com", reason: "verified" },
        status: "completed",
        processedAt: new Date(nowMs - 10 * dayMs),
        updatedAt: new Date(nowMs - 10 * dayMs),
      })
      .returning();
    const [recentCompleted] = await migratorDb
      .insert(outboxEvents)
      .values({
        tenantId: tenantAId,
        eventType: "domain.host_cache.invalidate",
        payloadJson: { hostname: "recent.example.com", reason: "verified" },
        status: "completed",
        processedAt: new Date(nowMs - 3 * dayMs),
        updatedAt: new Date(nowMs - 3 * dayMs),
      })
      .returning();
    const [oldDeadLetter] = await migratorDb
      .insert(outboxEvents)
      .values({
        tenantId: tenantAId,
        eventType: "notification.order.placed",
        payloadJson: { orderId: randomUUID() },
        status: "dead_letter",
        updatedAt: new Date(nowMs - 35 * dayMs),
      })
      .returning();
    const [recentDeadLetter] = await migratorDb
      .insert(outboxEvents)
      .values({
        tenantId: tenantAId,
        eventType: "notification.order.placed",
        payloadJson: { orderId: randomUUID() },
        status: "dead_letter",
        updatedAt: new Date(nowMs - 10 * dayMs),
      })
      .returning();
    const [oldPending] = await migratorDb
      .insert(outboxEvents)
      .values({
        tenantId: tenantAId,
        eventType: "notification.order.placed",
        payloadJson: { orderId: randomUUID() },
        status: "pending",
        nextAttemptAt: new Date(nowMs + 3600_000),
        updatedAt: new Date(nowMs - 40 * dayMs),
      })
      .returning();

    // Direct DELETE still fails for haatghor_app (42501)
    if (oldCompleted) {
      await withTenant(
        tenantAId,
        async (tx) => {
          await expect(
            tx
              .delete(outboxEvents)
              .where(eq(outboxEvents.id, oldCompleted.id)),
          ).rejects.toSatisfy((err: unknown) => extractPgErrorCode(err) === "42501");
        },
        { db: appDb },
      );
    }

    // Passing (1, 1, 1000) still enforces >= 7d / >= 30d floors
    const pruned = await pruneOldOutboxEvents(1, 1, 1000, { db: appDb });
    expect(pruned.completedDeleted).toBeGreaterThanOrEqual(1);
    expect(pruned.deadLetterDeleted).toBeGreaterThanOrEqual(1);

    const remainingRows = await migratorDb
      .select({ id: outboxEvents.id })
      .from(outboxEvents)
      .where(eq(outboxEvents.tenantId, tenantAId));
    const remainingIds = new Set(remainingRows.map((r) => r.id));

    expect(remainingIds.has(oldCompleted?.id ?? "")).toBe(false);
    expect(remainingIds.has(oldDeadLetter?.id ?? "")).toBe(false);
    expect(remainingIds.has(recentCompleted?.id ?? "")).toBe(true);
    expect(remainingIds.has(recentDeadLetter?.id ?? "")).toBe(true);
    expect(remainingIds.has(oldPending?.id ?? "")).toBe(true);
  });

  it("enqueues zero-PII notification outbox events across COD, Manual MFS, BYOG, late IPN, and courier transitions", async () => {
    // 1. COD -> notification.order.placed
    const cod = await placeGuestCodOrder(
      tenantAId,
      {
        lines: [{ variantId: variantAId, qty: 1 }],
        deliveryZone: "inside_dhaka",
        couponCode: null,
        idempotencyKey: randomUUID(),
        customerName: "COD Buyer",
        customerPhone: "01711100001",
        deliveryAddress: "Dhanmondi, Dhaka",
        customerNote: "",
      },
      { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
    );

    // 2. Manual MFS -> placed, then verify_mfs -> payment_verified, and another reject_mfs -> payment_rejected
    const mfs1 = await placeGuestManualMfsOrder(
      tenantAId,
      {
        lines: [{ variantId: variantAId, qty: 1 }],
        deliveryZone: "inside_dhaka",
        couponCode: null,
        idempotencyKey: randomUUID(),
        customerName: "MFS Buyer 1",
        customerPhone: "01711100002",
        deliveryAddress: "Banani, Dhaka",
        customerNote: "",
        mfsProvider: "bkash",
        mfsTrxId: `G6MFS1${randomUUID().slice(0, 4).toUpperCase()}`,
        mfsSenderPhone: "01711100002",
      },
      { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
    );

    const mfs2 = await placeGuestManualMfsOrder(
      tenantAId,
      {
        lines: [{ variantId: variantAId, qty: 1 }],
        deliveryZone: "inside_dhaka",
        couponCode: null,
        idempotencyKey: randomUUID(),
        customerName: "MFS Buyer 2",
        customerPhone: "01711100003",
        deliveryAddress: "Gulshan, Dhaka",
        customerNote: "",
        mfsProvider: "bkash",
        mfsTrxId: `G6MFS2${randomUUID().slice(0, 4).toUpperCase()}`,
        mfsSenderPhone: "01711100003",
      },
      { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
    );

    await withTenant(
      tenantAId,
      async (tx) => {
        await transitionMerchantOrder(tx, tenantAId, mfs1.order.id, {
          action: "verify_mfs",
          role: "owner",
          actorUserId: ownerA1Id,
        });
        await transitionMerchantOrder(tx, tenantAId, mfs2.order.id, {
          action: "reject_mfs",
          role: "owner",
          actorUserId: ownerA1Id,
        });

        // Pack mfs1 for courier dispatch
        await transitionMerchantOrder(tx, tenantAId, mfs1.order.id, {
          action: "pack",
          role: "packer",
          actorUserId: ownerA1Id,
        });

        const dispatchClaim = await claimCourierDispatch(
          tx,
          tenantAId,
          mfs1.order.id,
          { encryptionKey: TEST_COURIER_KEY },
        );
        await finalizeCourierDispatch(tx, tenantAId, {
          orderId: mfs1.order.id,
          shipmentId: dispatchClaim.shipmentId,
          leaseToken: dispatchClaim.leaseToken,
          consignmentId: "CON-G6-1",
          trackingCode: "TRK-G6-1",
          remoteStatus: "in_review",
          rawPayload: { status: "in_review" },
          actorUserId: ownerA1Id,
        });

        // Subsequent tracking sync / webhook while already shipped does not duplicate
        await applyCourierTrackingSync(tx, tenantAId, {
          orderId: mfs1.order.id,
          shipmentId: dispatchClaim.shipmentId,
          nextStatus: "in_transit",
          actorUserId: ownerA1Id,
        });

        const orderCtx = await getOrderNotificationContext(
          tx,
          tenantAId,
          mfs1.order.id,
        );
        expect(orderCtx?.storeDisplayName).toBe("Kalam Gate 6");
        expect(orderCtx?.activeShipment?.trackingCode).toBe("TRK-G6-1");
      },
      { db: appDb },
    );

    // Verify applyCourierWebhookEvent also enqueues order.shipped when transitioning packed -> shipped
    const codPacked = await placeGuestCodOrder(
      tenantAId,
      {
        lines: [{ variantId: variantAId, qty: 1 }],
        deliveryZone: "inside_dhaka",
        couponCode: null,
        idempotencyKey: randomUUID(),
        customerName: "Webhook Ship Buyer",
        customerPhone: "01711100009",
        deliveryAddress: "Mirpur, Dhaka",
        customerNote: "",
      },
      { db: appDb, receiptTokenSecret: TEST_RECEIPT_SECRET },
    );
    await withTenant(
      tenantAId,
      async (tx) => {
        await transitionMerchantOrder(tx, tenantAId, codPacked.order.id, {
          action: "confirm",
          role: "owner",
          actorUserId: ownerA1Id,
        });
        await transitionMerchantOrder(tx, tenantAId, codPacked.order.id, {
          action: "pack",
          role: "packer",
          actorUserId: ownerA1Id,
        });
      },
      { db: appDb },
    );
    await migratorDb.insert(shipments).values({
      tenantId: tenantAId,
      orderId: codPacked.order.id,
      courierConfigId: courierConfigAId,
      provider: "steadfast",
      status: "dispatching",
      dispatchLeaseToken: randomUUID(),
      dispatchLeaseExpiresAt: new Date(Date.now() - 60_000),
      consignmentId: "CON-G6-WH-1",
      codAmountPaisa: codPacked.order.totalPaisa,
    });
    await withTenant(
      tenantAId,
      async (tx) => {
        const wh = await applyCourierWebhookEvent(tx, tenantAId, {
          provider: "steadfast",
          consignmentId: "CON-G6-WH-1",
          invoice: codPacked.order.orderNumber,
          nextStatus: "in_transit",
          rawStatus: "in_transit",
          trackingMessage: "On the way",
          rawPayload: { status: "in_transit" },
        });
        expect(wh.updated).toBe(true);
      },
      { db: appDb },
    );

    // 3. BYOG pending_payment does NOT enqueue order.placed until paid; cancelled late IPN enqueues late_payment_flagged
    const byogUnpaid = await placeGuestByogOrder(
      tenantAId,
      {
        lines: [{ variantId: variantAId, qty: 1 }],
        deliveryZone: "inside_dhaka",
        couponCode: null,
        idempotencyKey: randomUUID(),
        customerName: "BYOG Buyer",
        customerPhone: "01711100004",
        deliveryAddress: "Uttara, Dhaka",
        customerNote: "",
      },
      {
        db: appDb,
        receiptTokenSecret: TEST_RECEIPT_SECRET,
        paymentEncryptionKey: TEST_PAYMENT_KEY,
      },
    );

    const tenantOutboxRows = await migratorDb
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.tenantId, tenantAId));

    expect(
      tenantOutboxRows.some(
        (r) =>
          r.eventType === "notification.order.placed" &&
          r.dedupeKey === `notify:order_placed:${byogUnpaid.order.id}`,
      ),
    ).toBe(false);

    await withTenant(
      tenantAId,
      async (tx) => {
        await applySslCommerzValidation(tx, tenantAId, {
          gatewayTranId: byogUnpaid.order.orderNumber,
          valId: "VAL-G6-PAID",
          validatedAmountPaisa: byogUnpaid.order.totalPaisa,
          currency: "BDT",
          validationStatus: "VALID",
        });
      },
      { db: appDb },
    );

    const [byogCancelled] = await migratorDb
      .insert(orders)
      .values({
        tenantId: tenantAId,
        orderNumber: `HG-261209-${randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`,
        idempotencyKey: randomUUID(),
        payloadHash: "late-hash",
        receiptTokenHash: "late-receipt",
        customerName: "Late Buyer",
        customerPhone: "01711100005",
        deliveryZone: "inside_dhaka",
        deliveryAddress: "Dhaka",
        paymentMethod: "byog_sslcommerz",
        paymentStatus: "pending_payment",
        orderStatus: "cancelled",
        restockedAt: new Date(),
        gatewayProvider: "sslcommerz",
        gatewayTranId: `HG-261209-${randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`,
        reservationExpiresAt: new Date(Date.now() - 60_000),
        subtotalPaisa: 10_000,
        bundleDiscountPaisa: 0,
        couponDiscountPaisa: 0,
        deliveryFeePaisa: 0,
        totalPaisa: 10_000,
      })
      .returning();
    expect(byogCancelled).toBeDefined();
    if (byogCancelled) {
      await withTenant(
        tenantAId,
        async (tx) => {
          await applySslCommerzValidation(tx, tenantAId, {
            orderId: byogCancelled.id,
            gatewayTranId: byogCancelled.gatewayTranId ?? "",
            valId: "VAL-G6-LATE",
            validatedAmountPaisa: byogCancelled.totalPaisa,
            currency: "BDT",
            validationStatus: "VALID",
          });
        },
        { db: appDb },
      );
    }

    const finalOutbox = await migratorDb
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.tenantId, tenantAId));

    const hasDedupe = (key: string, type: string) =>
      finalOutbox.some((r) => r.dedupeKey === key && r.eventType === type);

    expect(
      hasDedupe(
        `notify:order_placed:${cod.order.id}`,
        "notification.order.placed",
      ),
    ).toBe(true);
    expect(
      hasDedupe(
        `notify:order_placed:${mfs1.order.id}`,
        "notification.order.placed",
      ),
    ).toBe(true);
    expect(
      hasDedupe(
        `notify:order_placed:${byogUnpaid.order.id}`,
        "notification.order.placed",
      ),
    ).toBe(true);
    expect(
      hasDedupe(
        `notify:payment_verified:${mfs1.order.id}`,
        "notification.order.payment_verified",
      ),
    ).toBe(true);
    expect(
      hasDedupe(
        `notify:payment_rejected:${mfs2.order.id}`,
        "notification.order.payment_rejected",
      ),
    ).toBe(true);
    expect(
      hasDedupe(
        `notify:order_shipped:${mfs1.order.id}`,
        "notification.order.shipped",
      ),
    ).toBe(true);
    expect(
      hasDedupe(
        `notify:order_shipped:${codPacked.order.id}`,
        "notification.order.shipped",
      ),
    ).toBe(true);
    if (byogCancelled) {
      expect(
        hasDedupe(
          `notify:late_payment:${byogCancelled.id}`,
          "notification.order.late_payment_flagged",
        ),
      ).toBe(true);
    }

    // Zero PII in notification outbox payload_json
    for (const row of finalOutbox) {
      if (row.eventType.startsWith("notification.")) {
        const serialized = JSON.stringify(row.payloadJson);
        expect(serialized).not.toContain("01711");
        expect(serialized).not.toContain("@");
        expect(serialized).not.toContain("Dhaka");
      }
    }
  });

  it("scopes getTenantIdByOrganizationId, getOwnerEmailForTenant, and getPendingInvitationNotificationContext strictly by tenantId", async () => {
    expect(await getTenantIdByOrganizationId(orgAId, appDb)).toBe(tenantAId);

    const ownerA = await getOwnerEmailForTenant(tenantAId, appDb);
    expect(ownerA?.userId).toBe(ownerA1Id);
    expect(ownerA?.storeDisplayName).toBe("Kalam Gate 6");

    const suffix = randomUUID().slice(0, 8);
    const pendingInvId = `g6-inv-pending-${suffix}`;
    const expiredInvId = `g6-inv-expired-${suffix}`;
    const acceptedInvId = `g6-inv-accepted-${suffix}`;

    await migratorDb.insert(invitation).values([
      {
        id: pendingInvId,
        organizationId: orgAId,
        email: "new-manager@test.local",
        role: "manager",
        status: "pending",
        expiresAt: new Date(Date.now() + 86_400_000),
        inviterId: ownerA1Id,
      },
      {
        id: expiredInvId,
        organizationId: orgAId,
        email: "expired@test.local",
        role: "packer",
        status: "pending",
        expiresAt: new Date(Date.now() - 60_000),
        inviterId: ownerA1Id,
      },
      {
        id: acceptedInvId,
        organizationId: orgAId,
        email: "accepted@test.local",
        role: "packer",
        status: "accepted",
        expiresAt: new Date(Date.now() + 86_400_000),
        inviterId: ownerA1Id,
      },
    ]);

    const invCtx = await getPendingInvitationNotificationContext(
      tenantAId,
      pendingInvId,
      { db: appDb },
    );
    expect(invCtx).toMatchObject({
      invitationId: pendingInvId,
      tenantId: tenantAId,
      storeDisplayName: "Kalam Gate 6",
      email: "new-manager@test.local",
      role: "manager",
    });

    // Cross-tenant, expired, and non-pending invitations return null
    expect(
      await getPendingInvitationNotificationContext(tenantBId, pendingInvId, {
        db: appDb,
      }),
    ).toBeNull();
    expect(
      await getPendingInvitationNotificationContext(tenantAId, expiredInvId, {
        db: appDb,
      }),
    ).toBeNull();
    expect(
      await getPendingInvitationNotificationContext(tenantAId, acceptedInvId, {
        db: appDb,
      }),
    ).toBeNull();

    // Verify order_items cleanup precondition for afterAll
    const items = await migratorDb
      .select({ id: orderItems.id })
      .from(orderItems)
      .where(and(eq(orderItems.tenantId, tenantAId)));
    expect(items.length).toBeGreaterThan(0);
  });
});
