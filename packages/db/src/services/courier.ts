import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
  AppError,
  buildOrderShippedNotificationDedupeKey,
  canAdvanceShipmentStatus,
  computeCourierCodAmountPaisa,
  courierConfigUpsertSchema,
  mapShipmentStatusToOrderStatus,
  paymentConfigUpsertSchema,
  type CourierConfigUpsertInput,
  type CourierProvider,
  type OrderStatus,
  type PaymentConfigUpsertInput,
  type PaymentStatus,
  type ShipmentStatus,
} from "@haatghor/shared";
import type { DbTx } from "../client";
import {
  orderEvents,
  orders,
  tenantCourierConfigs,
  tenantPaymentConfigs,
  shipments,
  type Order,
  type Shipment,
  type TenantPaymentConfig,
} from "../schema/index";
import {
  decryptCourierSecret,
  encryptCourierSecret,
  getSecretLast4,
  hashWebhookSecret,
} from "./crypto-vault";
import { enqueueOutboxEvent } from "./outbox";

async function enqueueOrderShippedNotificationIfTransitioned(
  tx: DbTx,
  tenantId: string,
  orderId: string,
  previousOrderStatus: string,
  nextOrderStatus: OrderStatus,
): Promise<void> {
  if (previousOrderStatus !== "shipped" && nextOrderStatus === "shipped") {
    await enqueueOutboxEvent(tx, tenantId, {
      eventType: "notification.order.shipped",
      dedupeKey: buildOrderShippedNotificationDedupeKey(orderId),
      payload: { orderId },
    });
  }
}

const uuidSchema = z.string().uuid();
const DEFAULT_DISPATCH_LEASE_SECONDS = 30;

export interface MaskedCourierConfig {
  configured: boolean;
  provider: CourierProvider;
  isActive: boolean;
  apiKeyLast4: string | null;
  secretKeyLast4: string | null;
  webhookSecretLast4: string | null;
  updatedAt: Date | null;
}

export async function listTenantPaymentConfigsForDashboard(
  tx: DbTx,
  tenantId: string,
): Promise<TenantPaymentConfig[]> {
  const validTenantId = uuidSchema.parse(tenantId);
  return tx
    .select()
    .from(tenantPaymentConfigs)
    .where(eq(tenantPaymentConfigs.tenantId, validTenantId))
    .orderBy(asc(tenantPaymentConfigs.provider));
}

export async function upsertTenantPaymentConfig(
  tx: DbTx,
  tenantId: string,
  input: PaymentConfigUpsertInput,
): Promise<TenantPaymentConfig> {
  const validTenantId = uuidSchema.parse(tenantId);
  const parsed = paymentConfigUpsertSchema.parse(input);
  const now = new Date();

  const [upserted] = await tx
    .insert(tenantPaymentConfigs)
    .values({
      tenantId: validTenantId,
      provider: parsed.provider,
      accountNumber: parsed.accountNumber,
      accountType: parsed.accountType,
      instructionsEn: parsed.instructionsEn,
      instructionsBn: parsed.instructionsBn,
      isActive: parsed.isActive,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [tenantPaymentConfigs.tenantId, tenantPaymentConfigs.provider],
      set: {
        accountNumber: parsed.accountNumber,
        accountType: parsed.accountType,
        instructionsEn: parsed.instructionsEn,
        instructionsBn: parsed.instructionsBn,
        isActive: parsed.isActive,
        updatedAt: now,
      },
    })
    .returning();

  if (!upserted) {
    throw new Error("Failed to upsert tenant payment config.");
  }
  return upserted;
}

export async function getTenantCourierConfigMasked(
  tx: DbTx,
  tenantId: string,
  provider: CourierProvider = "steadfast",
): Promise<MaskedCourierConfig> {
  const validTenantId = uuidSchema.parse(tenantId);
  const [row] = await tx
    .select({
      provider: tenantCourierConfigs.provider,
      isActive: tenantCourierConfigs.isActive,
      apiKeyLast4: tenantCourierConfigs.apiKeyLast4,
      secretKeyLast4: tenantCourierConfigs.secretKeyLast4,
      webhookSecretLast4: tenantCourierConfigs.webhookSecretLast4,
      updatedAt: tenantCourierConfigs.updatedAt,
    })
    .from(tenantCourierConfigs)
    .where(
      and(
        eq(tenantCourierConfigs.tenantId, validTenantId),
        eq(tenantCourierConfigs.provider, provider),
      ),
    )
    .limit(1);

  if (!row) {
    return {
      configured: false,
      provider,
      isActive: false,
      apiKeyLast4: null,
      secretKeyLast4: null,
      webhookSecretLast4: null,
      updatedAt: null,
    };
  }

  return {
    configured: true,
    provider: row.provider as CourierProvider,
    isActive: row.isActive,
    apiKeyLast4: row.apiKeyLast4,
    secretKeyLast4: row.secretKeyLast4,
    webhookSecretLast4: row.webhookSecretLast4,
    updatedAt: row.updatedAt,
  };
}

export async function upsertTenantCourierConfig(
  tx: DbTx,
  tenantId: string,
  input: CourierConfigUpsertInput,
  options: { encryptionKey?: string } = {},
): Promise<MaskedCourierConfig> {
  const validTenantId = uuidSchema.parse(tenantId);
  const parsed = courierConfigUpsertSchema.parse(input);

  const [existing] = await tx
    .select()
    .from(tenantCourierConfigs)
    .where(
      and(
        eq(tenantCourierConfigs.tenantId, validTenantId),
        eq(tenantCourierConfigs.provider, parsed.provider),
      ),
    )
    .limit(1);

  if (
    !existing &&
    (!parsed.apiKey || !parsed.secretKey || !parsed.webhookSecret)
  ) {
    throw new AppError(
      "VALIDATION_ERROR",
      "API key, secret key, and webhook secret are required for initial courier setup.",
      400,
    );
  }

  const apiKeyCiphertext = parsed.apiKey
    ? encryptCourierSecret(
        validTenantId,
        parsed.provider,
        parsed.apiKey,
        options.encryptionKey,
      )
    : existing?.apiKeyCiphertext;
  const secretKeyCiphertext = parsed.secretKey
    ? encryptCourierSecret(
        validTenantId,
        parsed.provider,
        parsed.secretKey,
        options.encryptionKey,
      )
    : existing?.secretKeyCiphertext;
  const webhookSecretHash = parsed.webhookSecret
    ? hashWebhookSecret(parsed.webhookSecret)
    : existing?.webhookSecretHash;

  if (!apiKeyCiphertext || !secretKeyCiphertext || !webhookSecretHash) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Incomplete courier credentials.",
      400,
    );
  }

  const apiKeyLast4 = parsed.apiKey
    ? getSecretLast4(parsed.apiKey)
    : (existing?.apiKeyLast4 ?? "••••");
  const secretKeyLast4 = parsed.secretKey
    ? getSecretLast4(parsed.secretKey)
    : (existing?.secretKeyLast4 ?? "••••");
  const webhookSecretLast4 = parsed.webhookSecret
    ? getSecretLast4(parsed.webhookSecret)
    : (existing?.webhookSecretLast4 ?? "••••");

  const now = new Date();
  const [saved] = await tx
    .insert(tenantCourierConfigs)
    .values({
      tenantId: validTenantId,
      provider: parsed.provider,
      apiKeyCiphertext,
      secretKeyCiphertext,
      apiKeyLast4,
      secretKeyLast4,
      webhookSecretHash,
      webhookSecretLast4,
      isActive: parsed.isActive,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [tenantCourierConfigs.tenantId, tenantCourierConfigs.provider],
      set: {
        apiKeyCiphertext,
        secretKeyCiphertext,
        apiKeyLast4,
        secretKeyLast4,
        webhookSecretHash,
        webhookSecretLast4,
        isActive: parsed.isActive,
        updatedAt: now,
      },
    })
    .returning();

  if (!saved) {
    throw new Error("Failed to persist courier configuration.");
  }

  return {
    configured: true,
    provider: saved.provider as CourierProvider,
    isActive: saved.isActive,
    apiKeyLast4: saved.apiKeyLast4,
    secretKeyLast4: saved.secretKeyLast4,
    webhookSecretLast4: saved.webhookSecretLast4,
    updatedAt: saved.updatedAt,
  };
}

export interface ClaimCourierDispatchResult {
  order: Order;
  shipmentId: string;
  leaseToken: string;
  needsReconcile: boolean;
  codAmountBdt: number;
  credentials: {
    apiKey: string;
    secretKey: string;
  };
}

/**
 * TX 1 of split dispatch: locks `orders` then `shipments`, claims or recovers
 * a 30-second `'dispatching'` lease row, and decrypts Steadfast keys in memory.
 */
export async function claimCourierDispatch(
  tx: DbTx,
  tenantId: string,
  orderId: string,
  options: {
    provider?: CourierProvider;
    encryptionKey?: string;
    previousEncryptionKey?: string;
    leaseSeconds?: number;
  } = {},
): Promise<ClaimCourierDispatchResult> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validOrderId = uuidSchema.parse(orderId);
  const provider = options.provider ?? "steadfast";
  const leaseSeconds = options.leaseSeconds ?? DEFAULT_DISPATCH_LEASE_SECONDS;

  // 1. Lock orders row first.
  const lockedOrders = await tx.execute<{ id: string }>(sql`
    SELECT id
    FROM orders
    WHERE tenant_id = ${validTenantId}::uuid
      AND id = ${validOrderId}::uuid
    FOR UPDATE
  `);
  if (lockedOrders.rows.length === 0) {
    throw new AppError("NOT_FOUND", "Order not found.", 404);
  }

  const [order] = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.tenantId, validTenantId), eq(orders.id, validOrderId)))
    .limit(1);

  if (!order) {
    throw new AppError("NOT_FOUND", "Order not found.", 404);
  }

  const paymentCleared =
    order.paymentMethod === "cod" || order.paymentStatus === "paid";
  if (order.orderStatus !== "packed" || !paymentCleared) {
    throw new AppError(
      "INVALID_ORDER_TRANSITION",
      "Order must be packed with cleared payment before courier dispatch.",
      409,
    );
  }

  // 2. Verify active courier config.
  const [config] = await tx
    .select()
    .from(tenantCourierConfigs)
    .where(
      and(
        eq(tenantCourierConfigs.tenantId, validTenantId),
        eq(tenantCourierConfigs.provider, provider),
      ),
    )
    .limit(1);

  if (!config || !config.isActive) {
    throw new AppError(
      "COURIER_CONFIG_MISSING",
      "Active Steadfast courier credentials are not configured for this store.",
      422,
    );
  }

  // 3. Lock existing non-cancelled shipments for this order.
  const lockedShipmentIds = await tx.execute<{ id: string }>(sql`
    SELECT id
    FROM shipments
    WHERE tenant_id = ${validTenantId}::uuid
      AND order_id = ${validOrderId}::uuid
      AND status <> 'cancelled'
    ORDER BY created_at DESC
    FOR UPDATE
  `);

  const nonCancelledShipments =
    lockedShipmentIds.rows.length > 0
      ? await tx
          .select()
          .from(shipments)
          .where(
            and(
              eq(shipments.tenantId, validTenantId),
              eq(shipments.orderId, validOrderId),
              ne(shipments.status, "cancelled"),
            ),
          )
          .orderBy(desc(shipments.createdAt))
      : [];

  const activeRow = nonCancelledShipments.find(
    (s) => s.status !== "dispatch_failed",
  );
  const hadPreviousFailure = nonCancelledShipments.some(
    (s) => s.status === "dispatch_failed",
  );

  const now = new Date();
  const leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000);
  const leaseToken = randomUUID();
  const codAmountPaisa = computeCourierCodAmountPaisa(
    order.totalPaisa,
    order.paymentStatus as PaymentStatus,
  );

  let shipmentId: string;
  let needsReconcile = hadPreviousFailure;

  if (activeRow) {
    if (activeRow.status !== "dispatching") {
      throw new AppError(
        "SHIPMENT_ALREADY_ACTIVE",
        "An active courier shipment already exists for this order.",
        409,
      );
    }
    if (
      activeRow.dispatchLeaseExpiresAt &&
      activeRow.dispatchLeaseExpiresAt.getTime() > now.getTime()
    ) {
      throw new AppError(
        "SHIPMENT_ALREADY_ACTIVE",
        "Courier dispatch is already in progress for this order.",
        409,
      );
    }

    // Stale 'dispatching' lease recovery: UPDATE in place rather than INSERT.
    const [updatedLease] = await tx
      .update(shipments)
      .set({
        courierConfigId: config.id,
        codAmountPaisa,
        dispatchLeaseToken: leaseToken,
        dispatchLeaseExpiresAt: leaseExpiresAt,
        updatedAt: now,
      })
      .where(
        and(
          eq(shipments.tenantId, validTenantId),
          eq(shipments.id, activeRow.id),
          eq(shipments.status, "dispatching"),
        ),
      )
      .returning({ id: shipments.id });

    if (!updatedLease) {
      throw new AppError(
        "SHIPMENT_ALREADY_ACTIVE",
        "Failed to acquire stale dispatch lease.",
        409,
      );
    }
    shipmentId = updatedLease.id;
    needsReconcile = true;
  } else {
    const [inserted] = await tx
      .insert(shipments)
      .values({
        tenantId: validTenantId,
        orderId: validOrderId,
        courierConfigId: config.id,
        provider,
        status: "dispatching",
        dispatchLeaseToken: leaseToken,
        dispatchLeaseExpiresAt: leaseExpiresAt,
        codAmountPaisa,
      })
      .returning({ id: shipments.id });

    if (!inserted) {
      throw new Error("Failed to claim dispatch shipment row.");
    }
    shipmentId = inserted.id;
  }

  const decryptOpts = {
    ...(options.encryptionKey ? { key: options.encryptionKey } : {}),
    ...(options.previousEncryptionKey
      ? { previousKey: options.previousEncryptionKey }
      : {}),
  };

  return {
    order,
    shipmentId,
    leaseToken,
    needsReconcile,
    codAmountBdt: Math.round(codAmountPaisa / 100),
    credentials: {
      apiKey: decryptCourierSecret(
        validTenantId,
        provider,
        config.apiKeyCiphertext,
        decryptOpts,
      ),
      secretKey: decryptCourierSecret(
        validTenantId,
        provider,
        config.secretKeyCiphertext,
        decryptOpts,
      ),
    },
  };
}

/**
 * TX 2 of split dispatch: fences on `dispatching` + `dispatchLeaseToken` + `packed`
 * and applies the mapped Steadfast state monotonically.
 */
export async function finalizeCourierDispatch(
  tx: DbTx,
  tenantId: string,
  input: {
    orderId: string;
    shipmentId: string;
    leaseToken: string;
    consignmentId: string | null;
    trackingCode: string | null;
    remoteStatus: ShipmentStatus;
    rawPayload: Record<string, unknown>;
    actorUserId: string;
  },
): Promise<{ order: Order; shipment: Shipment }> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validOrderId = uuidSchema.parse(input.orderId);
  const validShipmentId = uuidSchema.parse(input.shipmentId);
  const validLeaseToken = uuidSchema.parse(input.leaseToken);

  await tx.execute(sql`
    SELECT id FROM orders
    WHERE tenant_id = ${validTenantId}::uuid AND id = ${validOrderId}::uuid
    FOR UPDATE
  `);
  await tx.execute(sql`
    SELECT id FROM shipments
    WHERE tenant_id = ${validTenantId}::uuid AND id = ${validShipmentId}::uuid
    FOR UPDATE
  `);

  const [order] = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.tenantId, validTenantId), eq(orders.id, validOrderId)))
    .limit(1);
  const [shipment] = await tx
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.tenantId, validTenantId),
        eq(shipments.id, validShipmentId),
      ),
    )
    .limit(1);

  if (
    !order ||
    !shipment ||
    shipment.status !== "dispatching" ||
    shipment.dispatchLeaseToken !== validLeaseToken ||
    order.orderStatus !== "packed"
  ) {
    throw new AppError(
      "INVALID_ORDER_TRANSITION",
      "Dispatch lease or order state is no longer valid for finalization.",
      409,
    );
  }

  const nextShipmentStatus = canAdvanceShipmentStatus(
    "dispatching",
    input.remoteStatus,
  )
    ? input.remoteStatus
    : "in_review";
  const nextOrderStatus = mapShipmentStatusToOrderStatus(
    nextShipmentStatus,
    order.orderStatus,
  );
  const now = new Date();

  const [updatedShipment] = await tx
    .update(shipments)
    .set({
      status: nextShipmentStatus,
      consignmentId: input.consignmentId,
      trackingCode: input.trackingCode,
      dispatchLeaseExpiresAt: null,
      dispatchLeaseToken: null,
      providerMetadataJson: input.rawPayload,
      lastSyncedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(shipments.tenantId, validTenantId),
        eq(shipments.id, validShipmentId),
      ),
    )
    .returning();

  const [updatedOrder] = await tx
    .update(orders)
    .set({
      orderStatus: nextOrderStatus,
      updatedAt: now,
    })
    .where(and(eq(orders.tenantId, validTenantId), eq(orders.id, validOrderId)))
    .returning();

  if (!updatedShipment || !updatedOrder) {
    throw new Error("Failed to finalize courier dispatch.");
  }

  await tx.insert(orderEvents).values({
    tenantId: validTenantId,
    orderId: validOrderId,
    actorType: "merchant",
    actorUserId: input.actorUserId,
    eventType: "courier_dispatched",
    metadataJson: {
      provider: shipment.provider,
      shipmentId: updatedShipment.id,
      consignmentId: updatedShipment.consignmentId,
      trackingCode: updatedShipment.trackingCode,
      shipmentStatus: updatedShipment.status,
      orderStatus: updatedOrder.orderStatus,
    },
  });

  await enqueueOrderShippedNotificationIfTransitioned(
    tx,
    validTenantId,
    validOrderId,
    order.orderStatus,
    updatedOrder.orderStatus as OrderStatus,
  );

  return { order: updatedOrder, shipment: updatedShipment };
}

export async function failCourierDispatch(
  tx: DbTx,
  tenantId: string,
  input: {
    orderId: string;
    shipmentId: string;
    leaseToken: string;
    errorMessage: string;
    actorUserId: string;
  },
): Promise<Shipment | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validOrderId = uuidSchema.parse(input.orderId);
  const validShipmentId = uuidSchema.parse(input.shipmentId);
  const validLeaseToken = uuidSchema.parse(input.leaseToken);

  await tx.execute(sql`
    SELECT id FROM orders
    WHERE tenant_id = ${validTenantId}::uuid AND id = ${validOrderId}::uuid
    FOR UPDATE
  `);
  await tx.execute(sql`
    SELECT id FROM shipments
    WHERE tenant_id = ${validTenantId}::uuid AND id = ${validShipmentId}::uuid
    FOR UPDATE
  `);

  const now = new Date();
  const [failedShipment] = await tx
    .update(shipments)
    .set({
      status: "dispatch_failed",
      dispatchLeaseExpiresAt: null,
      dispatchLeaseToken: null,
      providerMetadataJson: { error: input.errorMessage },
      updatedAt: now,
    })
    .where(
      and(
        eq(shipments.tenantId, validTenantId),
        eq(shipments.id, validShipmentId),
        eq(shipments.status, "dispatching"),
        eq(shipments.dispatchLeaseToken, validLeaseToken),
      ),
    )
    .returning();

  if (!failedShipment) {
    return null;
  }

  await tx.insert(orderEvents).values({
    tenantId: validTenantId,
    orderId: validOrderId,
    actorType: "merchant",
    actorUserId: input.actorUserId,
    eventType: "courier_dispatch_failed",
    metadataJson: {
      shipmentId: failedShipment.id,
      error: input.errorMessage,
    },
  });

  return failedShipment;
}

export interface CourierSyncContext {
  order: Order;
  shipment: Shipment;
  credentials: {
    apiKey: string;
    secretKey: string;
  };
}

export async function getCourierSyncContext(
  tx: DbTx,
  tenantId: string,
  orderId: string,
  options: {
    provider?: CourierProvider;
    encryptionKey?: string;
    previousEncryptionKey?: string;
  } = {},
): Promise<CourierSyncContext> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validOrderId = uuidSchema.parse(orderId);
  const provider = options.provider ?? "steadfast";

  const [order] = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.tenantId, validTenantId), eq(orders.id, validOrderId)))
    .limit(1);

  if (!order) {
    throw new AppError("NOT_FOUND", "Order not found.", 404);
  }

  const [shipment] = await tx
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.tenantId, validTenantId),
        eq(shipments.orderId, validOrderId),
        eq(shipments.provider, provider),
      ),
    )
    .orderBy(desc(shipments.createdAt))
    .limit(1);

  if (!shipment) {
    throw new AppError(
      "INVALID_ORDER_TRANSITION",
      "No courier shipment exists for this order.",
      409,
    );
  }

  const [config] = await tx
    .select()
    .from(tenantCourierConfigs)
    .where(
      and(
        eq(tenantCourierConfigs.tenantId, validTenantId),
        eq(tenantCourierConfigs.provider, provider),
      ),
    )
    .limit(1);

  if (!config || !config.isActive) {
    throw new AppError(
      "COURIER_CONFIG_MISSING",
      "Active courier credentials are not configured for this store.",
      422,
    );
  }

  const decryptOpts = {
    ...(options.encryptionKey ? { key: options.encryptionKey } : {}),
    ...(options.previousEncryptionKey
      ? { previousKey: options.previousEncryptionKey }
      : {}),
  };

  return {
    order,
    shipment,
    credentials: {
      apiKey: decryptCourierSecret(
        validTenantId,
        provider,
        config.apiKeyCiphertext,
        decryptOpts,
      ),
      secretKey: decryptCourierSecret(
        validTenantId,
        provider,
        config.secretKeyCiphertext,
        decryptOpts,
      ),
    },
  };
}

export async function applyCourierTrackingSync(
  tx: DbTx,
  tenantId: string,
  input: {
    orderId: string;
    shipmentId: string;
    nextStatus: ShipmentStatus | null;
    consignmentId?: string | null;
    trackingCode?: string | null;
    rawPayload?: Record<string, unknown>;
    actorUserId: string;
  },
): Promise<{ order: Order; shipment: Shipment; updated: boolean }> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validOrderId = uuidSchema.parse(input.orderId);
  const validShipmentId = uuidSchema.parse(input.shipmentId);

  await tx.execute(sql`
    SELECT id FROM orders
    WHERE tenant_id = ${validTenantId}::uuid AND id = ${validOrderId}::uuid
    FOR UPDATE
  `);
  await tx.execute(sql`
    SELECT id FROM shipments
    WHERE tenant_id = ${validTenantId}::uuid AND id = ${validShipmentId}::uuid
    FOR UPDATE
  `);

  const [order] = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.tenantId, validTenantId), eq(orders.id, validOrderId)))
    .limit(1);
  const [shipment] = await tx
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.tenantId, validTenantId),
        eq(shipments.id, validShipmentId),
      ),
    )
    .limit(1);

  if (!order || !shipment) {
    throw new AppError("NOT_FOUND", "Order or shipment not found.", 404);
  }

  const now = new Date();
  const canAdvance =
    input.nextStatus !== null &&
    canAdvanceShipmentStatus(shipment.status as ShipmentStatus, input.nextStatus);

  if (!canAdvance || input.nextStatus === null) {
    const [touched] = await tx
      .update(shipments)
      .set({ lastSyncedAt: now, updatedAt: now })
      .where(
        and(
          eq(shipments.tenantId, validTenantId),
          eq(shipments.id, validShipmentId),
        ),
      )
      .returning();
    return { order, shipment: touched ?? shipment, updated: false };
  }

  const nextOrderStatus = mapShipmentStatusToOrderStatus(
    input.nextStatus,
    order.orderStatus as OrderStatus,
  );
  const wasDispatching = shipment.status === "dispatching";

  const [updatedShipment] = await tx
    .update(shipments)
    .set({
      status: input.nextStatus,
      consignmentId: input.consignmentId ?? shipment.consignmentId,
      trackingCode: input.trackingCode ?? shipment.trackingCode,
      ...(wasDispatching
        ? { dispatchLeaseExpiresAt: null, dispatchLeaseToken: null }
        : {}),
      ...(input.rawPayload ? { providerMetadataJson: input.rawPayload } : {}),
      lastSyncedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(shipments.tenantId, validTenantId),
        eq(shipments.id, validShipmentId),
      ),
    )
    .returning();

  const [updatedOrder] = await tx
    .update(orders)
    .set({
      orderStatus: nextOrderStatus,
      updatedAt: now,
    })
    .where(and(eq(orders.tenantId, validTenantId), eq(orders.id, validOrderId)))
    .returning();

  await tx.insert(orderEvents).values({
    tenantId: validTenantId,
    orderId: validOrderId,
    actorType: "merchant",
    actorUserId: input.actorUserId,
    eventType: "courier_tracking_synced",
    metadataJson: {
      shipmentId: validShipmentId,
      previousShipmentStatus: shipment.status,
      shipmentStatus: input.nextStatus,
      previousOrderStatus: order.orderStatus,
      orderStatus: nextOrderStatus,
    },
  });

  await enqueueOrderShippedNotificationIfTransitioned(
    tx,
    validTenantId,
    validOrderId,
    order.orderStatus,
    nextOrderStatus,
  );

  return {
    order: updatedOrder ?? order,
    shipment: updatedShipment ?? shipment,
    updated: true,
  };
}

export async function getCourierWebhookAuthConfig(
  tx: DbTx,
  tenantId: string,
  provider: CourierProvider,
): Promise<{ isActive: boolean; webhookSecretHash: string } | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const [row] = await tx
    .select({
      isActive: tenantCourierConfigs.isActive,
      webhookSecretHash: tenantCourierConfigs.webhookSecretHash,
    })
    .from(tenantCourierConfigs)
    .where(
      and(
        eq(tenantCourierConfigs.tenantId, validTenantId),
        eq(tenantCourierConfigs.provider, provider),
      ),
    )
    .limit(1);

  return row ?? null;
}

export interface ApplyCourierWebhookResult {
  matched: boolean;
  retryAfterSeconds: number | null;
  updated: boolean;
}

/**
 * Applies an authenticated Steadfast webhook using an unlocked candidate lookup
 * (with `invoice` fallback for `'dispatching'` rows) followed by global
 * `orders FOR UPDATE -> shipments FOR UPDATE` lock order.
 */
export async function applyCourierWebhookEvent(
  tx: DbTx,
  tenantId: string,
  input: {
    provider: CourierProvider;
    consignmentId: string | null;
    invoice: string | null;
    nextStatus: ShipmentStatus;
    rawStatus: string;
    trackingMessage: string | null;
    rawPayload: Record<string, unknown>;
  },
): Promise<ApplyCourierWebhookResult> {
  const validTenantId = uuidSchema.parse(tenantId);

  let target: {
    shipmentId: string;
    orderId: string;
    status: string;
    dispatchLeaseExpiresAt: Date | null;
  } | null = null;

  if (input.consignmentId) {
    const [byCid] = await tx
      .select({
        shipmentId: shipments.id,
        orderId: shipments.orderId,
        status: shipments.status,
        dispatchLeaseExpiresAt: shipments.dispatchLeaseExpiresAt,
      })
      .from(shipments)
      .where(
        and(
          eq(shipments.tenantId, validTenantId),
          eq(shipments.provider, input.provider),
          eq(shipments.consignmentId, input.consignmentId),
        ),
      )
      .limit(1);
    target = byCid ?? null;
  }

  if (!target && input.invoice) {
    const [byInvoice] = await tx
      .select({
        shipmentId: shipments.id,
        orderId: shipments.orderId,
        status: shipments.status,
        dispatchLeaseExpiresAt: shipments.dispatchLeaseExpiresAt,
      })
      .from(shipments)
      .innerJoin(
        orders,
        and(
          eq(orders.tenantId, shipments.tenantId),
          eq(orders.id, shipments.orderId),
        ),
      )
      .where(
        and(
          eq(shipments.tenantId, validTenantId),
          eq(shipments.provider, input.provider),
          eq(orders.orderNumber, input.invoice.trim().toUpperCase()),
          ne(shipments.status, "cancelled"),
        ),
      )
      .orderBy(desc(shipments.createdAt))
      .limit(1);
    target = byInvoice ?? null;
  }

  if (!target) {
    return { matched: false, retryAfterSeconds: null, updated: false };
  }

  const now = new Date();
  if (
    target.status === "dispatching" &&
    target.dispatchLeaseExpiresAt &&
    target.dispatchLeaseExpiresAt.getTime() > now.getTime()
  ) {
    return { matched: true, retryAfterSeconds: 5, updated: false };
  }

  // Global lock order: orders FOR UPDATE -> shipments FOR UPDATE.
  await tx.execute(sql`
    SELECT id FROM orders
    WHERE tenant_id = ${validTenantId}::uuid AND id = ${target.orderId}::uuid
    FOR UPDATE
  `);
  await tx.execute(sql`
    SELECT id FROM shipments
    WHERE tenant_id = ${validTenantId}::uuid AND id = ${target.shipmentId}::uuid
    FOR UPDATE
  `);

  const [order] = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.tenantId, validTenantId), eq(orders.id, target.orderId)))
    .limit(1);
  const [shipment] = await tx
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.tenantId, validTenantId),
        eq(shipments.id, target.shipmentId),
      ),
    )
    .limit(1);

  if (!order || !shipment) {
    return { matched: false, retryAfterSeconds: null, updated: false };
  }

  if (
    !canAdvanceShipmentStatus(
      shipment.status as ShipmentStatus,
      input.nextStatus,
    )
  ) {
    return { matched: true, retryAfterSeconds: null, updated: false };
  }

  const nextOrderStatus = mapShipmentStatusToOrderStatus(
    input.nextStatus,
    order.orderStatus as OrderStatus,
  );
  const wasDispatching = shipment.status === "dispatching";

  await tx
    .update(shipments)
    .set({
      status: input.nextStatus,
      consignmentId: shipment.consignmentId ?? input.consignmentId,
      ...(wasDispatching
        ? { dispatchLeaseExpiresAt: null, dispatchLeaseToken: null }
        : {}),
      providerMetadataJson: input.rawPayload,
      lastWebhookAt: now,
      updatedAt: now,
    })
    .where(
      and(eq(shipments.tenantId, validTenantId), eq(shipments.id, shipment.id)),
    );

  await tx
    .update(orders)
    .set({
      orderStatus: nextOrderStatus,
      updatedAt: now,
    })
    .where(and(eq(orders.tenantId, validTenantId), eq(orders.id, order.id)));

  await tx.insert(orderEvents).values({
    tenantId: validTenantId,
    orderId: order.id,
    actorType: "webhook",
    actorUserId: null,
    eventType: "courier_webhook",
    metadataJson: {
      provider: input.provider,
      shipmentId: shipment.id,
      consignmentId: shipment.consignmentId ?? input.consignmentId,
      previousShipmentStatus: shipment.status,
      shipmentStatus: input.nextStatus,
      rawStatus: input.rawStatus,
      previousOrderStatus: order.orderStatus,
      orderStatus: nextOrderStatus,
      ...(input.trackingMessage
        ? { trackingMessage: input.trackingMessage }
        : {}),
    },
  });

  await enqueueOrderShippedNotificationIfTransitioned(
    tx,
    validTenantId,
    order.id,
    order.orderStatus,
    nextOrderStatus,
  );

  return { matched: true, retryAfterSeconds: null, updated: true };
}
