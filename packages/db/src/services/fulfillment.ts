import "server-only";
import { and, asc, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import {
  AppError,
  buildPaymentRejectedNotificationDedupeKey,
  buildPaymentVerifiedNotificationDedupeKey,
  isMfsVerificationOverdue,
  normalizeBdPhone,
  orderFilterQuerySchema,
  validateOrderTransition,
  type MerchantOrderTransitionAction,
  type OrderActorRole,
  type OrderFilterQuery,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
  type ShipmentStatus,
} from "@haatghor/shared";
import type { DbTx } from "../client";
import {
  coupons,
  orderEvents,
  orderItems,
  orders,
  shipments,
  tenantProfiles,
  type Order,
  type OrderEvent,
  type OrderItem,
  type Shipment,
} from "../schema/index";
import { enqueueOutboxEvent } from "./outbox";

const uuidSchema = z.string().uuid();

export interface MerchantOrderListItem {
  order: Order;
  isOverdueMfs: boolean;
  activeShipment: {
    id: string;
    status: ShipmentStatus;
    consignmentId: string | null;
    trackingCode: string | null;
  } | null;
}

export interface MerchantOrderListResult {
  items: MerchantOrderListItem[];
  nextCursor: string | null;
}

export interface MerchantOrderDetail {
  order: Order;
  items: OrderItem[];
  shipments: Shipment[];
  events: OrderEvent[];
  isOverdueMfs: boolean;
}

export interface OrderNotificationContext {
  orderId: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  totalPaisa: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  storeDisplayName: string;
  activeShipment: {
    id: string;
    status: ShipmentStatus;
    trackingCode: string | null;
    consignmentId: string | null;
  } | null;
}

export interface TransitionMerchantOrderInput {
  action: MerchantOrderTransitionAction;
  role: OrderActorRole;
  actorUserId: string;
  reason?: string | undefined;
}

export interface TransitionMerchantOrderResult {
  order: Order;
  event: OrderEvent;
  restockedItems: Array<{ variantId: string; qty: number }>;
  skippedDeletedItems: Array<{
    orderItemId: string;
    sku: string;
    variantTitle: string;
    qty: number;
  }>;
}

export async function listMerchantOrders(
  tx: DbTx,
  tenantId: string,
  rawQuery: Partial<OrderFilterQuery> = {},
): Promise<MerchantOrderListResult> {
  const validTenantId = uuidSchema.parse(tenantId);
  const query = orderFilterQuerySchema.parse(rawQuery);
  const conditions = [eq(orders.tenantId, validTenantId)];

  if (query.orderStatus) {
    conditions.push(eq(orders.orderStatus, query.orderStatus));
  }
  if (query.paymentStatus) {
    conditions.push(eq(orders.paymentStatus, query.paymentStatus));
  }
  if (query.paymentMethod) {
    conditions.push(eq(orders.paymentMethod, query.paymentMethod));
  }
  if (query.latePaymentOnly) {
    conditions.push(
      sql`${orders.latePaymentFlaggedAt} IS NOT NULL AND ${orders.paymentStatus} = 'paid'`,
    );
  }

  const trimmedSearch = query.q.trim();
  if (trimmedSearch.length > 0) {
    const pattern = `%${trimmedSearch}%`;
    const normalizedPhone = normalizeBdPhone(trimmedSearch);
    const phonePattern = `%${normalizedPhone}%`;
    const searchCond = or(
      ilike(orders.orderNumber, pattern),
      ilike(orders.customerPhone, phonePattern),
      ilike(orders.mfsTrxId, pattern),
      ilike(orders.gatewayTranId, pattern),
    );
    if (searchCond) {
      conditions.push(searchCond);
    }
  }

  if (query.cursor) {
    const [cursorRow] = await tx
      .select({ id: orders.id, createdAt: orders.createdAt })
      .from(orders)
      .where(
        and(eq(orders.tenantId, validTenantId), eq(orders.id, query.cursor)),
      )
      .limit(1);

    if (cursorRow) {
      conditions.push(
        sql`(${orders.createdAt}, ${orders.id}) < (${cursorRow.createdAt}, ${cursorRow.id}::uuid)`,
      );
    }
  }

  const rows = await tx
    .select()
    .from(orders)
    .where(and(...conditions))
    .orderBy(desc(orders.createdAt), desc(orders.id))
    .limit(query.limit + 1);

  const hasMore = rows.length > query.limit;
  const pageOrders = hasMore ? rows.slice(0, query.limit) : rows;
  const orderIds = pageOrders.map((row) => row.id);

  const shipmentRows =
    orderIds.length > 0
      ? await tx
          .select({
            id: shipments.id,
            orderId: shipments.orderId,
            status: shipments.status,
            consignmentId: shipments.consignmentId,
            trackingCode: shipments.trackingCode,
          })
          .from(shipments)
          .where(
            and(
              eq(shipments.tenantId, validTenantId),
              inArray(shipments.orderId, orderIds),
            ),
          )
          .orderBy(desc(shipments.createdAt))
      : [];

  const activeShipmentByOrderId = new Map<
    string,
    MerchantOrderListItem["activeShipment"]
  >();
  for (const shipment of shipmentRows) {
    if (
      shipment.status === "cancelled" ||
      shipment.status === "dispatch_failed"
    ) {
      continue;
    }
    if (!activeShipmentByOrderId.has(shipment.orderId)) {
      activeShipmentByOrderId.set(shipment.orderId, {
        id: shipment.id,
        status: shipment.status as ShipmentStatus,
        consignmentId: shipment.consignmentId,
        trackingCode: shipment.trackingCode,
      });
    }
  }

  const now = new Date();
  const items: MerchantOrderListItem[] = pageOrders.map((order) => ({
    order,
    isOverdueMfs: isMfsVerificationOverdue(
      order.createdAt,
      order.paymentStatus as PaymentStatus,
      order.orderStatus as OrderStatus,
      now,
    ),
    activeShipment: activeShipmentByOrderId.get(order.id) ?? null,
  }));

  const lastOrder = pageOrders[pageOrders.length - 1];
  return {
    items,
    nextCursor: hasMore && lastOrder ? lastOrder.id : null,
  };
}

export async function getMerchantOrderDetail(
  tx: DbTx,
  tenantId: string,
  orderId: string,
): Promise<MerchantOrderDetail | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validOrderId = uuidSchema.parse(orderId);

  const [order] = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.tenantId, validTenantId), eq(orders.id, validOrderId)))
    .limit(1);

  if (!order) {
    return null;
  }

  const items = await tx
    .select()
    .from(orderItems)
    .where(
      and(
        eq(orderItems.tenantId, validTenantId),
        eq(orderItems.orderId, validOrderId),
      ),
    )
    .orderBy(asc(orderItems.createdAt), asc(orderItems.id));

  const shipmentRows = await tx
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.tenantId, validTenantId),
        eq(shipments.orderId, validOrderId),
      ),
    )
    .orderBy(desc(shipments.createdAt), desc(shipments.id));

  const events = await tx
    .select()
    .from(orderEvents)
    .where(
      and(
        eq(orderEvents.tenantId, validTenantId),
        eq(orderEvents.orderId, validOrderId),
      ),
    )
    .orderBy(asc(orderEvents.createdAt), asc(orderEvents.id));

  return {
    order,
    items,
    shipments: shipmentRows,
    events,
    isOverdueMfs: isMfsVerificationOverdue(
      order.createdAt,
      order.paymentStatus as PaymentStatus,
      order.orderStatus as OrderStatus,
    ),
  };
}

/**
 * Hydrates live order, store display name, and latest active shipment
 * (excluding `'cancelled'` and `'dispatch_failed'`) for notification rendering.
 */
export async function getOrderNotificationContext(
  tx: DbTx,
  tenantId: string,
  orderId: string,
): Promise<OrderNotificationContext | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validOrderId = uuidSchema.parse(orderId);

  const [row] = await tx
    .select({
      orderId: orders.id,
      orderNumber: orders.orderNumber,
      customerName: orders.customerName,
      customerPhone: orders.customerPhone,
      totalPaisa: orders.totalPaisa,
      paymentMethod: orders.paymentMethod,
      paymentStatus: orders.paymentStatus,
      orderStatus: orders.orderStatus,
      storeDisplayName: tenantProfiles.displayName,
    })
    .from(orders)
    .leftJoin(tenantProfiles, eq(tenantProfiles.tenantId, orders.tenantId))
    .where(and(eq(orders.tenantId, validTenantId), eq(orders.id, validOrderId)))
    .limit(1);

  if (!row) {
    return null;
  }

  const [activeShipment] = await tx
    .select({
      id: shipments.id,
      status: shipments.status,
      trackingCode: shipments.trackingCode,
      consignmentId: shipments.consignmentId,
    })
    .from(shipments)
    .where(
      and(
        eq(shipments.tenantId, validTenantId),
        eq(shipments.orderId, validOrderId),
        sql`${shipments.status} NOT IN ('cancelled', 'dispatch_failed')`,
      ),
    )
    .orderBy(desc(shipments.createdAt), desc(shipments.id))
    .limit(1);

  return {
    orderId: row.orderId,
    orderNumber: row.orderNumber,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    totalPaisa: row.totalPaisa,
    paymentMethod: row.paymentMethod as PaymentMethod,
    paymentStatus: row.paymentStatus as PaymentStatus,
    orderStatus: row.orderStatus as OrderStatus,
    storeDisplayName: row.storeDisplayName ?? "Haatghor",
    activeShipment: activeShipment
      ? {
          id: activeShipment.id,
          status: activeShipment.status as ShipmentStatus,
          trackingCode: activeShipment.trackingCode,
          consignmentId: activeShipment.consignmentId,
        }
      : null,
  };
}

export interface RestockOrderResult {
  order: Order;
  restockedItems: Array<{ variantId: string; qty: number }>;
  skippedDeletedItems: Array<{
    orderItemId: string;
    sku: string;
    variantTitle: string;
    qty: number;
  }>;
}

/**
 * Shared atomic restock helper owning `orders.restocked_at = now()` (`WHERE restocked_at IS NULL`)
 * and preserving the global `orders -> shipments -> product_variants (ASC) -> coupons` lock order.
 * Callers must already hold `FOR UPDATE` on `orders` (and `shipments` where applicable).
 */
export async function restockOrderInventoryAndCoupon(
  tx: DbTx,
  tenantId: string,
  lockedOrder: Order,
  now: Date = new Date(),
  targetStatuses: {
    paymentStatus?: PaymentStatus;
    orderStatus?: OrderStatus;
  } = {},
): Promise<RestockOrderResult | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const [claimed] = await tx
    .update(orders)
    .set({
      ...(targetStatuses.paymentStatus !== undefined
        ? { paymentStatus: targetStatuses.paymentStatus }
        : {}),
      ...(targetStatuses.orderStatus !== undefined
        ? { orderStatus: targetStatuses.orderStatus }
        : {}),
      restockedAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(orders.tenantId, validTenantId),
        eq(orders.id, lockedOrder.id),
        sql`${orders.restockedAt} IS NULL`,
      ),
    )
    .returning();

  if (!claimed) {
    return null;
  }

  const itemRows = await tx
    .select()
    .from(orderItems)
    .where(
      and(
        eq(orderItems.tenantId, validTenantId),
        eq(orderItems.orderId, lockedOrder.id),
      ),
    )
    .orderBy(asc(orderItems.id));

  const restockedItems: Array<{ variantId: string; qty: number }> = [];
  const skippedDeletedItems: Array<{
    orderItemId: string;
    sku: string;
    variantTitle: string;
    qty: number;
  }> = [];

  const qtyByVariantId = new Map<string, number>();
  for (const item of itemRows) {
    if (item.variantId === null) {
      skippedDeletedItems.push({
        orderItemId: item.id,
        sku: item.sku,
        variantTitle: item.variantTitle,
        qty: item.qty,
      });
      continue;
    }
    qtyByVariantId.set(
      item.variantId,
      (qtyByVariantId.get(item.variantId) ?? 0) + item.qty,
    );
  }

  const sortedVariantEntries = Array.from(qtyByVariantId.entries()).sort(
    ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0),
  );

  if (sortedVariantEntries.length > 0) {
    const variantIdsSql = sql`ARRAY[${sql.join(
      sortedVariantEntries.map(([variantId]) => sql`${variantId}::uuid`),
      sql`, `,
    )}]`;
    const qtysSql = sql`ARRAY[${sql.join(
      sortedVariantEntries.map(([, qty]) => sql`${qty}::int`),
      sql`, `,
    )}]`;

    const restockCte = await tx.execute<{
      variant_id: string;
      qty: number;
    }>(sql`
      WITH to_restock AS (
        SELECT u.variant_id, u.qty
        FROM unnest(${variantIdsSql}, ${qtysSql}) AS u(variant_id, qty)
        ORDER BY u.variant_id ASC
      ),
      locked AS (
        SELECT pv.id
        FROM product_variants pv
        INNER JOIN to_restock tr ON tr.variant_id = pv.id
        WHERE pv.tenant_id = ${validTenantId}::uuid
        ORDER BY pv.id ASC
        FOR UPDATE OF pv
      )
      UPDATE product_variants pv
      SET
        stock_qty = pv.stock_qty + tr.qty,
        updated_at = now()
      FROM to_restock tr
      INNER JOIN locked l ON l.id = tr.variant_id
      WHERE pv.tenant_id = ${validTenantId}::uuid
        AND pv.id = tr.variant_id
      RETURNING pv.id AS variant_id, tr.qty
    `);

    for (const row of restockCte.rows) {
      restockedItems.push({ variantId: row.variant_id, qty: row.qty });
    }
  }

  if (lockedOrder.couponId !== null) {
    await tx
      .update(coupons)
      .set({
        usedCount: sql`GREATEST(0, ${coupons.usedCount} - 1)`,
        updatedAt: now,
      })
      .where(
        and(
          eq(coupons.tenantId, validTenantId),
          eq(coupons.id, lockedOrder.couponId),
        ),
      );
  }

  return {
    order: claimed,
    restockedItems,
    skippedDeletedItems,
  };
}

/**
 * Applies a validated merchant fulfillment transition inside `withTenant()` using
 * the global `orders -> shipments -> product_variants (ASC) -> coupons` lock order.
 */
export async function transitionMerchantOrder(
  tx: DbTx,
  tenantId: string,
  orderId: string,
  input: TransitionMerchantOrderInput,
): Promise<TransitionMerchantOrderResult> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validOrderId = uuidSchema.parse(orderId);

  // 1. Lock orders row first.
  const lockedOrderResult = await tx.execute<Order>(sql`
    SELECT *
    FROM orders
    WHERE tenant_id = ${validTenantId}::uuid
      AND id = ${validOrderId}::uuid
    FOR UPDATE
  `);
  const rawOrderRow = lockedOrderResult.rows[0] as
    | Record<string, unknown>
    | undefined;
  if (!rawOrderRow) {
    throw new AppError("NOT_FOUND", "Order not found.", 404);
  }

  const [lockedOrder] = await tx
    .select()
    .from(orders)
    .where(and(eq(orders.tenantId, validTenantId), eq(orders.id, validOrderId)))
    .limit(1);

  if (!lockedOrder) {
    throw new AppError("NOT_FOUND", "Order not found.", 404);
  }

  // 2. Lock shipments for this order second (preserving orders -> shipments lock order).
  const shipmentStatusesResult = await tx.execute<{ status: string }>(sql`
    SELECT status
    FROM shipments
    WHERE tenant_id = ${validTenantId}::uuid
      AND order_id = ${validOrderId}::uuid
    FOR UPDATE
  `);
  const hasActiveShipment = shipmentStatusesResult.rows.some(
    (row) => row.status !== "cancelled" && row.status !== "dispatch_failed",
  );

  const now = new Date();
  const transition = validateOrderTransition({
    action: input.action,
    role: input.role,
    paymentMethod: lockedOrder.paymentMethod as PaymentMethod,
    paymentStatus: lockedOrder.paymentStatus as PaymentStatus,
    orderStatus: lockedOrder.orderStatus as OrderStatus,
    restockedAt: lockedOrder.restockedAt,
    hasActiveShipment,
    reservationExpiresAt: lockedOrder.reservationExpiresAt,
    now,
  });

  let restockedItems: Array<{ variantId: string; qty: number }> = [];
  let skippedDeletedItems: Array<{
    orderItemId: string;
    sku: string;
    variantTitle: string;
    qty: number;
  }> = [];

  let updatedOrder: Order | undefined;

  if (transition.requiresRestock) {
    const restocked = await restockOrderInventoryAndCoupon(
      tx,
      validTenantId,
      lockedOrder,
      now,
      {
        paymentStatus: transition.paymentStatus,
        orderStatus: transition.orderStatus,
      },
    );
    if (!restocked) {
      throw new AppError(
        "ORDER_ALREADY_RESTOCKED",
        "Order inventory has already been restocked.",
        409,
      );
    }
    updatedOrder = restocked.order;
    restockedItems = restocked.restockedItems;
    skippedDeletedItems = restocked.skippedDeletedItems;
  } else {
    const [updated] = await tx
      .update(orders)
      .set({
        paymentStatus: transition.paymentStatus,
        orderStatus: transition.orderStatus,
        ...(input.action === "verify_mfs"
          ? { mfsVerifiedAt: now, mfsVerifiedBy: input.actorUserId }
          : {}),
        ...(input.action === "mark_refunded"
          ? { refundedAt: now, refundedBy: input.actorUserId }
          : {}),
        updatedAt: now,
      })
      .where(
        and(eq(orders.tenantId, validTenantId), eq(orders.id, validOrderId)),
      )
      .returning();
    updatedOrder = updated;
  }

  if (!updatedOrder) {
    throw new Error("Failed to persist order state transition.");
  }

  const [event] = await tx
    .insert(orderEvents)
    .values({
      tenantId: validTenantId,
      orderId: validOrderId,
      actorType: "merchant",
      actorUserId: input.actorUserId,
      eventType: input.action,
      metadataJson: {
        previousPaymentStatus: lockedOrder.paymentStatus,
        previousOrderStatus: lockedOrder.orderStatus,
        paymentStatus: updatedOrder.paymentStatus,
        orderStatus: updatedOrder.orderStatus,
        ...(input.reason ? { reason: input.reason } : {}),
        ...(transition.requiresRestock
          ? {
              restocked_items: restockedItems,
              skipped_deleted_items: skippedDeletedItems,
              couponRestored: lockedOrder.couponId !== null,
            }
          : {}),
      },
    })
    .returning();

  if (!event) {
    throw new Error("Failed to append order event.");
  }

  if (input.action === "verify_mfs") {
    await enqueueOutboxEvent(tx, validTenantId, {
      eventType: "notification.order.payment_verified",
      dedupeKey: buildPaymentVerifiedNotificationDedupeKey(validOrderId),
      payload: { orderId: validOrderId },
    });
  } else if (input.action === "reject_mfs") {
    await enqueueOutboxEvent(tx, validTenantId, {
      eventType: "notification.order.payment_rejected",
      dedupeKey: buildPaymentRejectedNotificationDedupeKey(validOrderId),
      payload: { orderId: validOrderId },
    });
  }

  return {
    order: updatedOrder,
    event,
    restockedItems,
    skippedDeletedItems,
  };
}
