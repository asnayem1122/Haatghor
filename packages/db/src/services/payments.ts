import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  AppError,
  buildLatePaymentNotificationDedupeKey,
  buildOrderPlacedNotificationDedupeKey,
  gatewayConfigUpsertSchema,
  type GatewayConfigUpsertInput,
  type GatewayProvider,
} from "@haatghor/shared";
import { getDefaultDbClient, type DbClient, type DbTx } from "../client";
import {
  orderEvents,
  orders,
  tenantGatewayConfigs,
  type Order,
} from "../schema/index";
import { withTenant } from "../tenant";
import {
  decryptPaymentSecret,
  encryptPaymentSecret,
  getSecretLast4,
} from "./crypto-vault";
import { restockOrderInventoryAndCoupon } from "./fulfillment";
import { completeOutboxEvent, enqueueOutboxEvent } from "./outbox";

const uuidSchema = z.string().uuid();

export interface MaskedGatewayConfig {
  configured: boolean;
  provider: GatewayProvider;
  isSandbox: boolean;
  isActive: boolean;
  storeIdLast4: string | null;
  storePasswdLast4: string | null;
  updatedAt: Date | null;
}

export interface DecryptedGatewayConfig {
  id: string;
  provider: GatewayProvider;
  storeId: string;
  storePasswd: string;
  isSandbox: boolean;
  isActive: boolean;
}

export interface ApplySslCommerzValidationInput {
  orderId?: string | undefined;
  gatewayTranId: string;
  valId: string;
  validatedAmountPaisa: number;
  currency: string;
  validationStatus: string;
  actorType?: "webhook" | "system" | undefined;
  outboxCompletion?:
    | {
        outboxEventId: string;
        leaseToken: string;
      }
    | undefined;
  rawMetadata?: Record<string, unknown> | undefined;
  now?: Date | undefined;
}

export interface ApplySslCommerzValidationResult {
  outcome: "paid" | "late_payment_flagged" | "already_settled";
  order: Order;
}

export async function getTenantGatewayConfigMasked(
  tx: DbTx,
  tenantId: string,
  provider: GatewayProvider = "sslcommerz",
): Promise<MaskedGatewayConfig> {
  const validTenantId = uuidSchema.parse(tenantId);
  const [row] = await tx
    .select({
      provider: tenantGatewayConfigs.provider,
      isSandbox: tenantGatewayConfigs.isSandbox,
      isActive: tenantGatewayConfigs.isActive,
      storeIdLast4: tenantGatewayConfigs.storeIdLast4,
      storePasswdLast4: tenantGatewayConfigs.storePasswdLast4,
      updatedAt: tenantGatewayConfigs.updatedAt,
    })
    .from(tenantGatewayConfigs)
    .where(
      and(
        eq(tenantGatewayConfigs.tenantId, validTenantId),
        eq(tenantGatewayConfigs.provider, provider),
      ),
    )
    .limit(1);

  if (!row) {
    return {
      configured: false,
      provider,
      isSandbox: true,
      isActive: false,
      storeIdLast4: null,
      storePasswdLast4: null,
      updatedAt: null,
    };
  }

  return {
    configured: true,
    provider: row.provider as GatewayProvider,
    isSandbox: row.isSandbox,
    isActive: row.isActive,
    storeIdLast4: row.storeIdLast4,
    storePasswdLast4: row.storePasswdLast4,
    updatedAt: row.updatedAt,
  };
}

export async function upsertTenantGatewayConfig(
  tx: DbTx,
  tenantId: string,
  input: GatewayConfigUpsertInput,
  options: { encryptionKey?: string | undefined } = {},
): Promise<MaskedGatewayConfig> {
  const validTenantId = uuidSchema.parse(tenantId);
  const parsed = gatewayConfigUpsertSchema.parse(input);

  const [existing] = await tx
    .select()
    .from(tenantGatewayConfigs)
    .where(
      and(
        eq(tenantGatewayConfigs.tenantId, validTenantId),
        eq(tenantGatewayConfigs.provider, parsed.provider),
      ),
    )
    .limit(1);

  if (!existing && (!parsed.storeId || !parsed.storePasswd)) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Store ID and Store Password are required for initial payment gateway setup.",
      400,
    );
  }

  const storeIdCiphertext = parsed.storeId
    ? encryptPaymentSecret(
        validTenantId,
        parsed.provider,
        parsed.storeId,
        options.encryptionKey,
      )
    : existing?.storeIdCiphertext;

  const storePasswdCiphertext = parsed.storePasswd
    ? encryptPaymentSecret(
        validTenantId,
        parsed.provider,
        parsed.storePasswd,
        options.encryptionKey,
      )
    : existing?.storePasswdCiphertext;

  if (!storeIdCiphertext || !storePasswdCiphertext) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Incomplete payment gateway credentials.",
      400,
    );
  }

  const storeIdLast4 = parsed.storeId
    ? getSecretLast4(parsed.storeId)
    : (existing?.storeIdLast4 ?? "••••");
  const storePasswdLast4 = parsed.storePasswd
    ? getSecretLast4(parsed.storePasswd)
    : (existing?.storePasswdLast4 ?? "••••");

  const now = new Date();
  const [saved] = await tx
    .insert(tenantGatewayConfigs)
    .values({
      tenantId: validTenantId,
      provider: parsed.provider,
      storeIdCiphertext,
      storePasswdCiphertext,
      storeIdLast4,
      storePasswdLast4,
      isSandbox: parsed.isSandbox,
      isActive: parsed.isActive,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [tenantGatewayConfigs.tenantId, tenantGatewayConfigs.provider],
      set: {
        storeIdCiphertext,
        storePasswdCiphertext,
        storeIdLast4,
        storePasswdLast4,
        isSandbox: parsed.isSandbox,
        isActive: parsed.isActive,
        updatedAt: now,
      },
    })
    .returning();

  if (!saved) {
    throw new Error("Failed to persist payment gateway configuration.");
  }

  return {
    configured: true,
    provider: saved.provider as GatewayProvider,
    isSandbox: saved.isSandbox,
    isActive: saved.isActive,
    storeIdLast4: saved.storeIdLast4,
    storePasswdLast4: saved.storePasswdLast4,
    updatedAt: saved.updatedAt,
  };
}

export async function hasActiveTenantGatewayConfig(
  tx: DbTx,
  tenantId: string,
  provider: GatewayProvider = "sslcommerz",
): Promise<boolean> {
  const validTenantId = uuidSchema.parse(tenantId);
  const [row] = await tx
    .select({ id: tenantGatewayConfigs.id })
    .from(tenantGatewayConfigs)
    .where(
      and(
        eq(tenantGatewayConfigs.tenantId, validTenantId),
        eq(tenantGatewayConfigs.provider, provider),
        eq(tenantGatewayConfigs.isActive, true),
      ),
    )
    .limit(1);

  return Boolean(row);
}

export async function getDecryptedTenantGatewayConfig(
  tx: DbTx,
  tenantId: string,
  provider: GatewayProvider = "sslcommerz",
  options: {
    encryptionKey?: string | undefined;
    previousEncryptionKey?: string | undefined;
    requireActive?: boolean | undefined;
  } = {},
): Promise<DecryptedGatewayConfig | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const [row] = await tx
    .select()
    .from(tenantGatewayConfigs)
    .where(
      and(
        eq(tenantGatewayConfigs.tenantId, validTenantId),
        eq(tenantGatewayConfigs.provider, provider),
      ),
    )
    .limit(1);

  if (!row || (options.requireActive && !row.isActive)) {
    return null;
  }

  return {
    id: row.id,
    provider: row.provider as GatewayProvider,
    storeId: decryptPaymentSecret(
      validTenantId,
      provider,
      row.storeIdCiphertext,
      {
        key: options.encryptionKey,
        previousKey: options.previousEncryptionKey,
      },
    ),
    storePasswd: decryptPaymentSecret(
      validTenantId,
      provider,
      row.storePasswdCiphertext,
      {
        key: options.encryptionKey,
        previousKey: options.previousEncryptionKey,
      },
    ),
    isSandbox: row.isSandbox,
    isActive: row.isActive,
  };
}

export async function getOrderForByogReturnOrIpn(
  tx: DbTx,
  tenantId: string,
  gatewayTranId: string,
  options: {
    encryptionKey?: string | undefined;
    previousEncryptionKey?: string | undefined;
  } = {},
): Promise<{
  order: Order | null;
  gatewayConfig: DecryptedGatewayConfig | null;
}> {
  const validTenantId = uuidSchema.parse(tenantId);
  const trimmedTranId = gatewayTranId.trim();
  const gatewayConfig = await getDecryptedTenantGatewayConfig(
    tx,
    validTenantId,
    "sslcommerz",
    {
      encryptionKey: options.encryptionKey,
      previousEncryptionKey: options.previousEncryptionKey,
      requireActive: false,
    },
  );
  const orderRow = trimmedTranId
    ? await tx
        .select()
        .from(orders)
        .where(
          and(
            eq(orders.tenantId, validTenantId),
            eq(orders.gatewayTranId, trimmedTranId),
          ),
        )
        .limit(1)
        .then((rows) => rows[0] ?? null)
    : null;

  return {
    order: orderRow,
    gatewayConfig,
  };
}

/**
 * Applies a server-to-server validated SSLCommerz `val_id` confirmation inside
 * `withTenant()` (`orders FOR UPDATE`), handling normal confirmation, idempotent
 * replays, conflicting `gateway_val_id` rejection (`409`), late-IPN flagging
 * without re-deducting stock, and optional atomic `outbox_events` completion.
 */
export async function applySslCommerzValidation(
  tx: DbTx,
  tenantId: string,
  input: ApplySslCommerzValidationInput,
): Promise<ApplySslCommerzValidationResult> {
  const validTenantId = uuidSchema.parse(tenantId);
  const trimmedTranId = input.gatewayTranId.trim();
  const trimmedValId = input.valId.trim();

  if (!trimmedTranId || !trimmedValId) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Both gatewayTranId and valId are required.",
      400,
    );
  }

  const lockResult = input.orderId
    ? await tx.execute<{ id: string }>(sql`
        SELECT id
        FROM orders
        WHERE tenant_id = ${validTenantId}::uuid
          AND id = ${uuidSchema.parse(input.orderId)}::uuid
        FOR UPDATE
      `)
    : await tx.execute<{ id: string }>(sql`
        SELECT id
        FROM orders
        WHERE tenant_id = ${validTenantId}::uuid
          AND gateway_tran_id = ${trimmedTranId}
        FOR UPDATE
      `);

  const lockedId = lockResult.rows[0]?.id;
  if (!lockedId) {
    throw new AppError("NOT_FOUND", "Order not found.", 404);
  }

  const [lockedOrder] = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.tenantId, validTenantId), eq(orders.id, lockedId)))
    .limit(1);

  if (!lockedOrder) {
    throw new AppError("NOT_FOUND", "Order not found.", 404);
  }

  if (
    lockedOrder.paymentMethod !== "byog_sslcommerz" ||
    lockedOrder.gatewayTranId !== trimmedTranId
  ) {
    throw new AppError(
      "INVALID_ORDER_TRANSITION",
      "Order does not match SSLCommerz transaction identifier.",
      409,
    );
  }

  const normalizedStatus = input.validationStatus.trim().toUpperCase();
  const normalizedCurrency = input.currency.trim().toUpperCase();
  if (
    (normalizedStatus !== "VALID" && normalizedStatus !== "VALIDATED") ||
    normalizedCurrency !== "BDT" ||
    !Number.isSafeInteger(input.validatedAmountPaisa) ||
    input.validatedAmountPaisa !== lockedOrder.totalPaisa
  ) {
    throw new AppError(
      "PAYMENT_UPSTREAM_ERROR",
      "SSLCommerz transaction validation did not match order amount, currency (BDT), or VALID status.",
      422,
    );
  }

  const completeOutboxIfNeeded = async () => {
    if (!input.outboxCompletion) {
      return;
    }
    await completeOutboxEvent(
      tx,
      validTenantId,
      input.outboxCompletion.outboxEventId,
      input.outboxCompletion.leaseToken,
    );
  };

  if (
    lockedOrder.paymentStatus === "paid" ||
    lockedOrder.paymentStatus === "refunded"
  ) {
    if (lockedOrder.gatewayValId === trimmedValId) {
      await completeOutboxIfNeeded();
      return { outcome: "already_settled", order: lockedOrder };
    }
    throw new AppError(
      "CONFLICT",
      "Order is already settled with a different SSLCommerz val_id.",
      409,
    );
  }

  const now = input.now ?? new Date();
  const actorType = input.actorType ?? "webhook";

  if (
    lockedOrder.orderStatus === "pending" &&
    lockedOrder.paymentStatus === "pending_payment" &&
    lockedOrder.restockedAt === null
  ) {
    const [updatedOrder] = await tx
      .update(orders)
      .set({
        paymentStatus: "paid",
        orderStatus: "confirmed",
        gatewayValId: trimmedValId,
        updatedAt: now,
      })
      .where(
        and(eq(orders.tenantId, validTenantId), eq(orders.id, lockedOrder.id)),
      )
      .returning();

    if (!updatedOrder) {
      throw new Error("Failed to persist SSLCommerz payment confirmation.");
    }

    await tx.insert(orderEvents).values({
      tenantId: validTenantId,
      orderId: lockedOrder.id,
      actorType,
      actorUserId: null,
      eventType: "payment_verified",
      metadataJson: {
        gatewayProvider: "sslcommerz",
        gatewayTranId: trimmedTranId,
        valId: trimmedValId,
        amountPaisa: input.validatedAmountPaisa,
        ...(input.rawMetadata ?? {}),
      },
    });

    await enqueueOutboxEvent(tx, validTenantId, {
      eventType: "notification.order.placed",
      dedupeKey: buildOrderPlacedNotificationDedupeKey(lockedOrder.id),
      payload: { orderId: lockedOrder.id },
    });

    await completeOutboxIfNeeded();
    return { outcome: "paid", order: updatedOrder };
  }

  if (
    lockedOrder.orderStatus === "cancelled" &&
    lockedOrder.restockedAt !== null
  ) {
    // Late IPN after reaper/abort cancellation: never re-deduct stock.
    const [updatedOrder] = await tx
      .update(orders)
      .set({
        paymentStatus: "paid",
        latePaymentFlaggedAt: now,
        gatewayValId: trimmedValId,
        updatedAt: now,
      })
      .where(
        and(eq(orders.tenantId, validTenantId), eq(orders.id, lockedOrder.id)),
      )
      .returning();

    if (!updatedOrder) {
      throw new Error("Failed to flag late SSLCommerz payment.");
    }

    await tx.insert(orderEvents).values({
      tenantId: validTenantId,
      orderId: lockedOrder.id,
      actorType,
      actorUserId: null,
      eventType: "late_payment_after_cancel",
      metadataJson: {
        gatewayProvider: "sslcommerz",
        gatewayTranId: trimmedTranId,
        valId: trimmedValId,
        amountPaisa: input.validatedAmountPaisa,
        ...(input.rawMetadata ?? {}),
      },
    });

    await enqueueOutboxEvent(tx, validTenantId, {
      eventType: "notification.order.late_payment_flagged",
      dedupeKey: buildLatePaymentNotificationDedupeKey(lockedOrder.id),
      payload: { orderId: lockedOrder.id },
    });

    await completeOutboxIfNeeded();
    return { outcome: "late_payment_flagged", order: updatedOrder };
  }

  throw new AppError(
    "INVALID_ORDER_TRANSITION",
    "Order state cannot accept SSLCommerz payment validation.",
    409,
  );
}

/**
 * Handles verified `fail` or `cancel` gateway returns on `pending` + `pending_payment`
 * BYOG orders by cancelling and restocking atomically.
 */
export async function applyByogCancellationOrFailure(
  tx: DbTx,
  tenantId: string,
  input: {
    gatewayTranId: string;
    outcome: "failed" | "cancelled";
    now?: Date | undefined;
  },
): Promise<{
  outcome: "cancelled" | "noop" | "not_found";
  order: Order | null;
}> {
  const validTenantId = uuidSchema.parse(tenantId);
  const trimmedTranId = input.gatewayTranId.trim();
  if (!trimmedTranId) {
    return { outcome: "not_found", order: null };
  }

  const lockResult = await tx.execute<{ id: string }>(sql`
    SELECT id
    FROM orders
    WHERE tenant_id = ${validTenantId}::uuid
      AND gateway_tran_id = ${trimmedTranId}
    FOR UPDATE
  `);
  const lockedId = lockResult.rows[0]?.id;
  if (!lockedId) {
    return { outcome: "not_found", order: null };
  }

  const [lockedOrder] = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.tenantId, validTenantId), eq(orders.id, lockedId)))
    .limit(1);

  await tx.execute(sql`
    SELECT id
    FROM shipments
    WHERE tenant_id = ${validTenantId}::uuid
      AND order_id = ${lockedId}::uuid
    FOR UPDATE
  `);

  if (!lockedOrder) {
    return { outcome: "not_found", order: null };
  }

  if (
    lockedOrder.paymentMethod !== "byog_sslcommerz" ||
    lockedOrder.paymentStatus !== "pending_payment" ||
    lockedOrder.orderStatus !== "pending" ||
    lockedOrder.restockedAt !== null
  ) {
    return { outcome: "noop", order: lockedOrder };
  }

  const now = input.now ?? new Date();
  const restockResult = await restockOrderInventoryAndCoupon(
    tx,
    validTenantId,
    lockedOrder,
    now,
    { orderStatus: "cancelled" },
  );

  if (!restockResult) {
    return { outcome: "noop", order: lockedOrder };
  }

  await tx.insert(orderEvents).values({
    tenantId: validTenantId,
    orderId: lockedOrder.id,
    actorType: "webhook",
    actorUserId: null,
    eventType:
      input.outcome === "failed"
        ? "byog_payment_failed"
        : "byog_payment_cancelled",
    metadataJson: {
      gatewayProvider: "sslcommerz",
      gatewayTranId: trimmedTranId,
      restocked_items: restockResult.restockedItems,
      skipped_deleted_items: restockResult.skippedDeletedItems,
      couponRestored: lockedOrder.couponId !== null,
    },
  });

  return { outcome: "cancelled", order: restockResult.order };
}

interface ExpiredByogRow {
  [key: string]: unknown;
  tenant_id: string;
  order_id: string;
}

/**
 * Discovers expired unpaid BYOG reservations across tenants via the
 * `haatghor_migrator`-owned `SECURITY DEFINER` RPC `find_expired_byog_reservations`.
 */
export async function findExpiredByogReservations(
  limit = 50,
  options: { db?: DbClient } = {},
): Promise<Array<{ tenantId: string; orderId: string }>> {
  const client = options.db ?? getDefaultDbClient();
  const safeLimit = Math.max(0, Math.floor(limit));
  const result = await client.execute<ExpiredByogRow>(sql`
    SELECT tenant_id, order_id
    FROM public.find_expired_byog_reservations(${safeLimit}::int)
  `);

  return result.rows.map((row) => ({
    tenantId: row.tenant_id,
    orderId: row.order_id,
  }));
}

/**
 * Reaps a single expired unpaid BYOG reservation inside `withTenant(tenantId)`.
 * Re-verifies preconditions under `orders FOR UPDATE` and returns `{ expired: false }`
 * cleanly as a no-op if already paid, cancelled, restocked, or not yet expired.
 */
export async function expireByogReservation(
  tenantId: string,
  orderId: string,
  options: { db?: DbClient; now?: Date } = {},
): Promise<{
  expired: boolean;
  order: Order | null;
  restockedItems: Array<{ variantId: string; qty: number }>;
}> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validOrderId = uuidSchema.parse(orderId);

  return withTenant(
    validTenantId,
    async (tx) => {
      await tx.execute(sql`
        SELECT id
        FROM orders
        WHERE tenant_id = ${validTenantId}::uuid
          AND id = ${validOrderId}::uuid
        FOR UPDATE
      `);

      const [lockedOrder] = await tx
        .select()
        .from(orders)
        .where(
          and(
            eq(orders.tenantId, validTenantId),
            eq(orders.id, validOrderId),
          ),
        )
        .limit(1);

      await tx.execute(sql`
        SELECT id
        FROM shipments
        WHERE tenant_id = ${validTenantId}::uuid
          AND order_id = ${validOrderId}::uuid
        FOR UPDATE
      `);

      const now = options.now ?? new Date();
      if (
        !lockedOrder ||
        lockedOrder.paymentMethod !== "byog_sslcommerz" ||
        lockedOrder.paymentStatus !== "pending_payment" ||
        lockedOrder.orderStatus !== "pending" ||
        lockedOrder.restockedAt !== null ||
        lockedOrder.reservationExpiresAt === null ||
        lockedOrder.reservationExpiresAt.getTime() > now.getTime()
      ) {
        return {
          expired: false,
          order: lockedOrder ?? null,
          restockedItems: [],
        };
      }

      const restockResult = await restockOrderInventoryAndCoupon(
        tx,
        validTenantId,
        lockedOrder,
        now,
        { orderStatus: "cancelled" },
      );

      if (!restockResult) {
        return {
          expired: false,
          order: lockedOrder,
          restockedItems: [],
        };
      }

      await tx.insert(orderEvents).values({
        tenantId: validTenantId,
        orderId: validOrderId,
        actorType: "system",
        actorUserId: null,
        eventType: "byog_reservation_expired",
        metadataJson: {
          reservationExpiresAt: lockedOrder.reservationExpiresAt.toISOString(),
          restocked_items: restockResult.restockedItems,
          skipped_deleted_items: restockResult.skippedDeletedItems,
          couponRestored: lockedOrder.couponId !== null,
        },
      });

      return {
        expired: true,
        order: restockResult.order,
        restockedItems: restockResult.restockedItems,
      };
    },
    options.db ? { db: options.db } : undefined,
  );
}
