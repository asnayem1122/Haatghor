import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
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
  domains,
  orderEvents,
  orderItems,
  orders,
  outboxEvents,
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
  abortByogCheckoutInit,
  applySslCommerzValidation,
  claimPendingOutboxEvents,
  completeOutboxEvent,
  createCategory,
  createCoupon,
  createPendingDomain,
  createProduct,
  createVariant,
  deleteTenantDomain,
  enqueueOutboxEvent,
  expireByogReservation,
  finalizeByogCheckoutInit,
  findExpiredByogReservations,
  getDecryptedTenantGatewayConfig,
  getTenantGatewayConfigMasked,
  hasActiveTenantGatewayConfig,
  listMerchantOrders,
  placeGuestByogOrder,
  provisionTenantStore,
  rescheduleOrDeadLetterOutboxEvent,
  seedDefaultDeliveryRules,
  transitionMerchantOrder,
  upsertTenantGatewayConfig,
  verifyTenantDomain,
  type DnsResolver,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";

const TEST_RECEIPT_SECRET = "test-receipt-secret-key-at-least-32-chars-long";
const TEST_PAYMENT_KEY =
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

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

describe("Gate 5 PostgreSQL 18 RLS, Outbox Worker RPCs, BYOG SSLCommerz & Custom Domains", () => {
  let appPool: Pool;
  let migratorPool: Pool;
  let appDb: DbClient;
  let migratorDb: DbClient;

  let tenantAId = "";
  let tenantBId = "";
  let actorUserId = "";
  let variantAId = "";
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
    actorUserId = `g5-test-user-${suffix}`;
    await migratorDb.insert(user).values({
      id: actorUserId,
      name: "Gate 5 Test Manager",
      email: `g5-${suffix}@test.local`,
      emailVerified: true,
    });

    tenantAId = await provisionTenantStore(`g5-a-${suffix}`, appDb);
    tenantBId = await provisionTenantStore(`g5-b-${suffix}`, appDb);
    createdTenantIds.push(tenantAId, tenantBId);

    await withTenant(
      tenantAId,
      async (tx) => {
        await seedDefaultDeliveryRules(tx, tenantAId);
        await upsertTenantGatewayConfig(
          tx,
          tenantAId,
          {
            provider: "sslcommerz",
            storeId: "kalam_store_id_1234",
            storePasswd: "kalam_store_passwd_5678",
            isSandbox: true,
            isActive: true,
          },
          { encryptionKey: TEST_PAYMENT_KEY },
        );

        const cat = await createCategory(tx, tenantAId, {
          slug: "jamdani",
          nameEn: "Jamdani",
        });
        const prod = await createProduct(tx, tenantAId, {
          categoryId: cat.id,
          slug: "dhakai-jamdani",
          titleEn: "Dhakai Jamdani",
          status: "active",
        });
        const v1 = await createVariant(tx, tenantAId, prod.id, {
          sku: `G5-A1-${suffix}`,
          title: "Standard",
          pricePaisa: 150_000,
          stockQty: 20,
        });
        variantAId = v1.id;

        const coupon = await createCoupon(tx, tenantAId, {
          code: "G5SAVE10",
          discountType: "fixed_paisa",
          discountValue: 10_000,
          minOrderPaisa: 50_000,
          maxUses: 10,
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
      },
      { db: appDb },
    );
  });

  afterAll(async () => {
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
      await migratorDb.delete(domains).where(eq(domains.tenantId, tid));
      await migratorDb.delete(coupons).where(eq(coupons.tenantId, tid));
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

    if (actorUserId) {
      await migratorDb.delete(user).where(eq(user.id, actorUserId));
    }

    await appPool.end();
    await migratorPool.end();
  });

  it("enforces FORCE RLS on tenant_gateway_configs & outbox_events and REVOKE DELETE on outbox_events", async () => {
    // Missing tenant context fails closed
    const noTenantGateway = await appDb.select().from(tenantGatewayConfigs);
    expect(noTenantGateway).toHaveLength(0);

    const noTenantOutbox = await appDb.select().from(outboxEvents);
    expect(noTenantOutbox).toHaveLength(0);

    // Tenant B cannot see Tenant A's gateway config
    await withTenant(
      tenantBId,
      async (tx) => {
        const rows = await tx.select().from(tenantGatewayConfigs);
        expect(rows).toHaveLength(0);
      },
      { db: appDb },
    );

    // haatghor_app cannot DELETE from outbox_events
    await withTenant(
      tenantAId,
      async (tx) => {
        const inserted = await enqueueOutboxEvent(tx, tenantAId, {
          eventType: "domain.host_cache.invalidate",
          dedupeKey: `revoke-check-${randomUUID()}`,
          payload: { hostname: "revoke-check.example.com", reason: "verified" },
        });

        await expect(
          tx
            .delete(outboxEvents)
            .where(eq(outboxEvents.id, inserted.id)),
        ).rejects.toSatisfy((err: unknown) => extractPgErrorCode(err) === "42501");
      },
      { db: appDb },
    );
  });

  it("supports gateway config partial-secret preservation and masked DTOs", async () => {
    await withTenant(
      tenantBId,
      async (tx) => {
        expect(
          await hasActiveTenantGatewayConfig(tx, tenantBId, "sslcommerz"),
        ).toBe(false);

        const created = await upsertTenantGatewayConfig(
          tx,
          tenantBId,
          {
            provider: "sslcommerz",
            storeId: "rodela_store_9876",
            storePasswd: "rodela_passwd_4321",
            isSandbox: true,
            isActive: true,
          },
          { encryptionKey: TEST_PAYMENT_KEY },
        );
        expect(created).toMatchObject({
          configured: true,
          provider: "sslcommerz",
          isSandbox: true,
          isActive: true,
          storeIdLast4: "9876",
          storePasswdLast4: "4321",
        });

        // Partial update toggling isSandbox without re-submitting secrets
        const toggled = await upsertTenantGatewayConfig(
          tx,
          tenantBId,
          {
            provider: "sslcommerz",
            isSandbox: false,
            isActive: true,
          },
          { encryptionKey: TEST_PAYMENT_KEY },
        );
        expect(toggled.isSandbox).toBe(false);
        expect(toggled.storeIdLast4).toBe("9876");
        expect(toggled.storePasswdLast4).toBe("4321");

        const decrypted = await getDecryptedTenantGatewayConfig(
          tx,
          tenantBId,
          "sslcommerz",
          { encryptionKey: TEST_PAYMENT_KEY },
        );
        expect(decrypted?.storeId).toBe("rodela_store_9876");
        expect(decrypted?.storePasswd).toBe("rodela_passwd_4321");

        const masked = await getTenantGatewayConfigMasked(tx, tenantBId);
        expect(masked.storeIdLast4).toBe("9876");
        expect(await hasActiveTenantGatewayConfig(tx, tenantBId)).toBe(true);
      },
      { db: appDb },
    );
  });

  it("executes outbox dedupe_key lifecycle, SKIP LOCKED claiming, lease fencing, reclaim, and dead-lettering", async () => {
    const dedupeKey = `outbox-life-${randomUUID()}`;
    let eventId = "";

    await withTenant(
      tenantAId,
      async (tx) => {
        const first = await enqueueOutboxEvent(tx, tenantAId, {
          eventType: "domain.host_cache.invalidate",
          dedupeKey,
          payload: { hostname: "shop1.example.com", reason: "verified" },
          maxAttempts: 2,
        });
        const coalesced = await enqueueOutboxEvent(tx, tenantAId, {
          eventType: "domain.host_cache.invalidate",
          dedupeKey,
          payload: { hostname: "shop1.example.com", reason: "verified" },
          maxAttempts: 2,
        });
        expect(coalesced.id).toBe(first.id);
        eventId = first.id;
      },
      { db: appDb },
    );

    // Claim via SECURITY DEFINER RPC (with concurrent claimers verifying SKIP LOCKED)
    const [claim1, claim2] = await Promise.all([
      claimPendingOutboxEvents(10, 60, { db: appDb }),
      claimPendingOutboxEvents(10, 60, { db: appDb }),
    ]);
    const allClaims = [...claim1, ...claim2].filter((c) => c.id === eventId);
    expect(allClaims).toHaveLength(1);
    const claimed = allClaims[0];
    expect(claimed).toBeDefined();
    if (!claimed) return;
    expect(claimed.attempts).toBe(1);

    // Wrong leaseToken cannot complete
    await withTenant(
      tenantAId,
      async (tx) => {
        const wrongDone = await completeOutboxEvent(
          tx,
          tenantAId,
          claimed.id,
          randomUUID(),
        );
        expect(wrongDone).toBe(false);
      },
      { db: appDb },
    );

    // Reschedule attempt 1 -> pending
    await withTenant(
      tenantAId,
      async (tx) => {
        const resched = await rescheduleOrDeadLetterOutboxEvent(
          tx,
          tenantAId,
          claimed.id,
          claimed.leaseToken,
          "Transient 503",
          0,
        );
        expect(resched).toEqual({ status: "pending", attempts: 1 });
      },
      { db: appDb },
    );

    // Claim attempt 2 (maxAttempts = 2)
    const reClaimedList = await claimPendingOutboxEvents(10, 1, { db: appDb });
    const reClaimed = reClaimedList.find((c) => c.id === eventId);
    expect(reClaimed?.attempts).toBe(2);
    if (!reClaimed) return;

    // Force lease expiry on attempt 2 -> next claim_pending_outbox_events moves it to dead_letter
    await migratorDb
      .update(outboxEvents)
      .set({ leaseExpiresAt: new Date(Date.now() - 10_000) })
      .where(eq(outboxEvents.id, reClaimed.id));

    const postExpiryClaim = await claimPendingOutboxEvents(10, 60, { db: appDb });
    expect(postExpiryClaim.some((c) => c.id === eventId)).toBe(false);

    await withTenant(
      tenantAId,
      async (tx) => {
        const [dead] = await tx
          .select()
          .from(outboxEvents)
          .where(eq(outboxEvents.id, eventId));
        expect(dead?.status).toBe("dead_letter");
      },
      { db: appDb },
    );

    // Re-enqueuing the same dedupeKey succeeds once no longer pending/processing
    await withTenant(
      tenantAId,
      async (tx) => {
        const reEnqueued = await enqueueOutboxEvent(tx, tenantAId, {
          eventType: "domain.host_cache.invalidate",
          dedupeKey,
          payload: { hostname: "shop1.example.com", reason: "deleted" },
        });
        expect(reEnqueued.id).not.toBe(eventId);
        expect(reEnqueued.status).toBe("pending");
      },
      { db: appDb },
    );
  });

  it("enforces orders_byog_sslcommerz_fields_check invariants", async () => {
    const baseOrder = {
      tenantId: tenantAId,
      orderNumber: "HG-261209-CHECK00001",
      idempotencyKey: randomUUID(),
      payloadHash: "abc",
      receiptTokenHash: "def",
      customerName: "Check Buyer",
      customerPhone: "01711000001",
      deliveryZone: "inside_dhaka",
      deliveryAddress: "Dhaka",
      paymentMethod: "byog_sslcommerz",
      paymentStatus: "pending_payment",
      orderStatus: "pending",
      reservationExpiresAt: new Date(Date.now() + 20 * 60_000),
      gatewayProvider: "sslcommerz",
      gatewayTranId: "HG-261209-CHECK00001",
      subtotalPaisa: 0,
      bundleDiscountPaisa: 0,
      couponDiscountPaisa: 0,
      deliveryFeePaisa: 0,
      totalPaisa: 0,
    };

    // 0 total forbidden
    await expect(
      migratorDb.insert(orders).values(baseOrder),
    ).rejects.toSatisfy((err: unknown) => extractPgErrorCode(err) === "23514");

    // paid without gateway_val_id forbidden
    await expect(
      migratorDb.insert(orders).values({
        ...baseOrder,
        subtotalPaisa: 10_000,
        totalPaisa: 10_000,
        paymentStatus: "paid",
        orderStatus: "confirmed",
        gatewayValId: null,
      }),
    ).rejects.toSatisfy((err: unknown) => extractPgErrorCode(err) === "23514");

    // refunded without refunded_at forbidden
    await expect(
      migratorDb.insert(orders).values({
        ...baseOrder,
        subtotalPaisa: 10_000,
        totalPaisa: 10_000,
        paymentStatus: "refunded",
        orderStatus: "cancelled",
        gatewayValId: "VAL-CHK-1",
        refundedAt: null,
      }),
    ).rejects.toSatisfy((err: unknown) => extractPgErrorCode(err) === "23514");
  });

  it("enforces concurrent < 3 pending BYOG limit per phone and supports initSession abort restock", async () => {
    const phone = "01799000111";
    const results = await Promise.allSettled(
      [1, 2, 3, 4].map((idx) =>
        placeGuestByogOrder(
          tenantAId,
          {
            lines: [{ variantId: variantAId, qty: 1 }],
            deliveryZone: "inside_dhaka",
            couponCode: null,
            idempotencyKey: randomUUID(),
            customerName: `Buyer ${String(idx)}`,
            customerPhone: phone,
            deliveryAddress: "Mirpur, Dhaka",
            customerNote: "",
          },
          {
            db: appDb,
            receiptTokenSecret: TEST_RECEIPT_SECRET,
            paymentEncryptionKey: TEST_PAYMENT_KEY,
          },
        ),
      ),
    );

    const fulfilled = results.filter(
      (r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof placeGuestByogOrder>>> =>
        r.status === "fulfilled",
    );
    const rejected = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );

    expect(fulfilled).toHaveLength(3);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toBeInstanceOf(StorefrontAppError);
    expect((rejected[0]?.reason as StorefrontAppError).code).toBe(
      "PENDING_BYOG_LIMIT",
    );

    // Abort one pending BYOG order (simulating initSession 5xx) and verify stock restocked
    const firstOrder = fulfilled[0]?.value.order;
    expect(firstOrder).toBeDefined();
    if (!firstOrder) return;

    const aborted = await abortByogCheckoutInit(
      tenantAId,
      firstOrder.id,
      "SSLCommerz initSession HTTP 502",
      { db: appDb },
    );
    expect(aborted.aborted).toBe(true);
    expect(aborted.order?.orderStatus).toBe("cancelled");
    expect(aborted.order?.restockedAt).not.toBeNull();

    // Finalize the remaining two so their gatewayUrl is populated
    for (const entry of fulfilled.slice(1)) {
      await finalizeByogCheckoutInit(
        tenantAId,
        entry.value.order.id,
        {
          sessionKey: `SESS-${entry.value.order.orderNumber}`,
          gatewayUrl: `https://sandbox.sslcommerz.com/pay/${entry.value.order.orderNumber}`,
        },
        { db: appDb },
      );
    }
  });

  it("reaps expired BYOG reservations, flags late IPNs without re-deducting stock, and marks refunded", async () => {
    const expiredCreatedAt = new Date(Date.now() - 25 * 60_000);
    const [stockBefore] = await migratorDb
      .select({ stockQty: productVariants.stockQty })
      .from(productVariants)
      .where(eq(productVariants.id, variantAId));
    const [couponBefore] = await migratorDb
      .select({ usedCount: coupons.usedCount })
      .from(coupons)
      .where(eq(coupons.id, couponAId));

    const placedLate = await placeGuestByogOrder(
      tenantAId,
      {
        lines: [{ variantId: variantAId, qty: 2 }],
        deliveryZone: "inside_dhaka",
        couponCode: "G5SAVE10",
        idempotencyKey: randomUUID(),
        customerName: "Late IPN Buyer",
        customerPhone: "01888111222",
        deliveryAddress: "Uttara, Dhaka",
        customerNote: "",
      },
      {
        db: appDb,
        receiptTokenSecret: TEST_RECEIPT_SECRET,
        paymentEncryptionKey: TEST_PAYMENT_KEY,
        now: expiredCreatedAt,
      },
    );

    const expiredList = await findExpiredByogReservations(50, { db: appDb });
    expect(expiredList.some((row) => row.orderId === placedLate.order.id)).toBe(
      true,
    );

    const reaped = await expireByogReservation(tenantAId, placedLate.order.id, {
      db: appDb,
    });
    expect(reaped.expired).toBe(true);
    expect(reaped.order?.orderStatus).toBe("cancelled");
    expect(reaped.order?.restockedAt).not.toBeNull();

    // Re-running reaper is a clean idempotent no-op
    const reapedAgain = await expireByogReservation(
      tenantAId,
      placedLate.order.id,
      { db: appDb },
    );
    expect(reapedAgain.expired).toBe(false);

    // Stock and coupon usage restored to exact pre-order values
    const [stockAfterReap] = await migratorDb
      .select({ stockQty: productVariants.stockQty })
      .from(productVariants)
      .where(eq(productVariants.id, variantAId));
    const [couponAfterReap] = await migratorDb
      .select({ usedCount: coupons.usedCount })
      .from(coupons)
      .where(eq(coupons.id, couponAId));
    expect(stockAfterReap?.stockQty).toBe(stockBefore?.stockQty);
    expect(couponAfterReap?.usedCount).toBe(couponBefore?.usedCount);

    // Late IPN arrives after cancellation: flags late_payment_flagged_at and does NOT re-deduct stock
    await withTenant(
      tenantAId,
      async (tx) => {
        const lateRes = await applySslCommerzValidation(tx, tenantAId, {
          gatewayTranId: placedLate.order.orderNumber,
          valId: "VAL-LATE-001",
          validatedAmountPaisa: placedLate.order.totalPaisa,
          currency: "BDT",
          validationStatus: "VALID",
          actorType: "webhook",
        });
        expect(lateRes.outcome).toBe("late_payment_flagged");
        expect(lateRes.order.orderStatus).toBe("cancelled");
        expect(lateRes.order.paymentStatus).toBe("paid");
        expect(lateRes.order.latePaymentFlaggedAt).not.toBeNull();
        expect(lateRes.order.gatewayValId).toBe("VAL-LATE-001");

        // Replaying with same valId is idempotent; conflicting valId throws 409
        const replay = await applySslCommerzValidation(tx, tenantAId, {
          gatewayTranId: placedLate.order.orderNumber,
          valId: "VAL-LATE-001",
          validatedAmountPaisa: placedLate.order.totalPaisa,
          currency: "BDT",
          validationStatus: "VALID",
        });
        expect(replay.outcome).toBe("already_settled");

        await expect(
          applySslCommerzValidation(tx, tenantAId, {
            gatewayTranId: placedLate.order.orderNumber,
            valId: "VAL-DIFFERENT-999",
            validatedAmountPaisa: placedLate.order.totalPaisa,
            currency: "BDT",
            validationStatus: "VALID",
          }),
        ).rejects.toMatchObject({ statusCode: 409 });

        // Queue latePaymentOnly filter finds it
        const lateList = await listMerchantOrders(tx, tenantAId, {
          latePaymentOnly: true,
        });
        expect(
          lateList.items.some((item) => item.order.id === placedLate.order.id),
        ).toBe(true);

        // Packer cannot mark_refunded (403)
        await expect(
          transitionMerchantOrder(tx, tenantAId, placedLate.order.id, {
            action: "mark_refunded",
            role: "packer",
            actorUserId,
          }),
        ).rejects.toMatchObject({ statusCode: 403 });

        // Manager marks refunded on cancelled late-IPN order
        const refundedCancelled = await transitionMerchantOrder(
          tx,
          tenantAId,
          placedLate.order.id,
          {
            action: "mark_refunded",
            role: "manager",
            actorUserId,
            reason: "Refunded via SSLCommerz portal",
          },
        );
        expect(refundedCancelled.order.paymentStatus).toBe("refunded");
        expect(refundedCancelled.order.orderStatus).toBe("cancelled");
        expect(refundedCancelled.order.refundedAt).not.toBeNull();
        expect(refundedCancelled.order.refundedBy).toBe(actorUserId);

        // Once refunded, latePaymentOnly filter no longer lists it
        const lateListAfter = await listMerchantOrders(tx, tenantAId, {
          latePaymentOnly: true,
        });
        expect(
          lateListAfter.items.some(
            (item) => item.order.id === placedLate.order.id,
          ),
        ).toBe(false);
      },
      { db: appDb },
    );

    const [stockAfterLate] = await migratorDb
      .select({ stockQty: productVariants.stockQty })
      .from(productVariants)
      .where(eq(productVariants.id, variantAId));
    expect(stockAfterLate?.stockQty).toBe(stockBefore?.stockQty);

    // Also verify mark_refunded on a returned paid BYOG order
    const [returnedByog] = await migratorDb
      .insert(orders)
      .values({
        tenantId: tenantAId,
        orderNumber: "HG-261209-RET0000001",
        idempotencyKey: randomUUID(),
        payloadHash: "ret-hash",
        receiptTokenHash: "ret-receipt-hash",
        customerName: "Returned Buyer",
        customerPhone: "01888111333",
        deliveryZone: "inside_dhaka",
        deliveryAddress: "Banani, Dhaka",
        paymentMethod: "byog_sslcommerz",
        paymentStatus: "paid",
        orderStatus: "returned",
        reservationExpiresAt: new Date(Date.now() + 20 * 60_000),
        gatewayProvider: "sslcommerz",
        gatewayTranId: "HG-261209-RET0000001",
        gatewayValId: "VAL-RET-001",
        subtotalPaisa: 50_000,
        bundleDiscountPaisa: 0,
        couponDiscountPaisa: 0,
        deliveryFeePaisa: 6_000,
        totalPaisa: 56_000,
      })
      .returning();

    expect(returnedByog).toBeDefined();
    if (!returnedByog) return;

    await withTenant(
      tenantAId,
      async (tx) => {
        const refundedReturned = await transitionMerchantOrder(
          tx,
          tenantAId,
          returnedByog.id,
          {
            action: "mark_refunded",
            role: "owner",
            actorUserId,
          },
        );
        expect(refundedReturned.order.paymentStatus).toBe("refunded");
        expect(refundedReturned.order.orderStatus).toBe("returned");
      },
      { db: appDb },
    );
  });

  it("enforces domains anti-squatting partial unique index, 5-unverified cap, and outbox invalidation", async () => {
    const sharedHostname = `shop-${randomUUID().slice(0, 6)}.example.com`;

    // Tenant B claims unverified domain first (squatting attempt)
    const domainB = await withTenant(
      tenantBId,
      (tx) =>
        createPendingDomain(tx, tenantBId, sharedHostname, {
          rootDomain: "localhost:3000",
        }),
      { db: appDb },
    );

    // Tenant A also creates pending domain for same hostname & verifies via DNS
    const domainA = await withTenant(
      tenantAId,
      (tx) =>
        createPendingDomain(tx, tenantAId, sharedHostname, {
          rootDomain: "localhost:3000",
        }),
      { db: appDb },
    );

    const resolverForA: DnsResolver = {
      resolveTxt(host: string) {
        if (host === `_haatghor-verify.${sharedHostname}`) {
          return Promise.resolve([
            [`haatghor-verify=${domainA.verificationToken ?? ""}`],
          ]);
        }
        return Promise.resolve([]);
      },
      resolveCname(host: string) {
        if (host === sharedHostname) {
          return Promise.resolve(["shops.localhost."]);
        }
        return Promise.resolve([]);
      },
    };

    const verifiedA = await verifyTenantDomain(tenantAId, domainA.id, {
      db: appDb,
      dnsResolver: resolverForA,
      rootDomain: "localhost:3000",
      cnameTarget: "shops.localhost",
    });
    expect(verifiedA.verifiedAt).not.toBeNull();

    // Tenant B attempting to verify same hostname fails with 409 DOMAIN_ALREADY_VERIFIED
    const resolverForB: DnsResolver = {
      resolveTxt() {
        return Promise.resolve([
          [`haatghor-verify=${domainB.verificationToken ?? ""}`],
        ]);
      },
      resolveCname() {
        return Promise.resolve(["shops.localhost"]);
      },
    };
    await expect(
      verifyTenantDomain(tenantBId, domainB.id, {
        db: appDb,
        dnsResolver: resolverForB,
        rootDomain: "localhost:3000",
        cnameTarget: "shops.localhost",
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AppError && err.code === "DOMAIN_ALREADY_VERIFIED",
    );

    // Outbox has domain.host_cache.invalidate for verifiedA
    await withTenant(
      tenantAId,
      async (tx) => {
        const queued = await tx
          .select()
          .from(outboxEvents)
          .where(
            and(
              eq(outboxEvents.tenantId, tenantAId),
              eq(outboxEvents.eventType, "domain.host_cache.invalidate"),
            ),
          );
        expect(
          queued.some(
            (ev) =>
              (ev.payloadJson as { hostname?: string }).hostname ===
              sharedHostname,
          ),
        ).toBe(true);

        // Delete verified domain enqueues invalidation
        const deleted = await deleteTenantDomain(tx, tenantAId, domainA.id);
        expect(deleted.invalidatedHostname).toBe(sharedHostname);
      },
      { db: appDb },
    );

    // 5-unverified-domain limit on Tenant A (commit 5, then verify 6th fails in separate TX)
    await withTenant(
      tenantAId,
      async (tx) => {
        for (let i = 1; i <= 5; i++) {
          await createPendingDomain(
            tx,
            tenantAId,
            `limit-${String(i)}-${randomUUID().slice(0, 6)}.example.com`,
            { rootDomain: "localhost:3000" },
          );
        }
      },
      { db: appDb },
    );

    await expect(
      withTenant(
        tenantAId,
        (tx) =>
          createPendingDomain(
            tx,
            tenantAId,
            `limit-6-${randomUUID().slice(0, 6)}.example.com`,
            { rootDomain: "localhost:3000" },
          ),
        { db: appDb },
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AppError && err.code === "DOMAIN_LIMIT_EXCEEDED",
    );
  });
});
