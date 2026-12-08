import "server-only";
import {
  CourierApiError,
  SteadfastCourierAdapter,
  type CourierAdapter,
} from "@haatghor/courier";
import {
  applyCourierTrackingSync,
  claimCourierDispatch,
  failCourierDispatch,
  finalizeCourierDispatch,
  getCourierSyncContext,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { AppError, type ShipmentStatus } from "@haatghor/shared";

type FinalizedDispatch = Awaited<ReturnType<typeof finalizeCourierDispatch>>;
type SyncedShipmentResult = Awaited<ReturnType<typeof applyCourierTrackingSync>>;

function readVaultKeyOptions(): {
  encryptionKey?: string;
  previousEncryptionKey?: string;
} {
  const encryptionKey = process.env.COURIER_ENCRYPTION_KEY?.trim();
  const previousEncryptionKey =
    process.env.COURIER_ENCRYPTION_KEY_PREVIOUS?.trim();
  return {
    ...(encryptionKey ? { encryptionKey } : {}),
    ...(previousEncryptionKey ? { previousEncryptionKey } : {}),
  };
}

function toCourierUpstreamError(error: unknown, fallbackMessage: string): AppError {
  if (error instanceof CourierApiError) {
    return error;
  }
  if (error instanceof AppError) {
    return error;
  }
  return new AppError(
    "COURIER_UPSTREAM_ERROR",
    error instanceof Error ? error.message : fallbackMessage,
    502,
  );
}

/**
 * Orchestrates split-phase Steadfast consignment creation cleanly outside
 * PostgreSQL transactions (`TX 1 claim -> external HTTP -> TX 2 finalize/fail`).
 */
export async function dispatchOrderToCourier(options: {
  tenantId: string;
  orderId: string;
  actorUserId: string;
  adapter?: CourierAdapter;
}): Promise<FinalizedDispatch & { reconciled: boolean }> {
  const adapter = options.adapter ?? new SteadfastCourierAdapter();
  const vaultKeys = readVaultKeyOptions();

  // TX 1: Lock order & shipment, acquire 30s 'dispatching' lease, decrypt credentials.
  const claimed = await withTenant(options.tenantId, (tx) =>
    claimCourierDispatch(tx, options.tenantId, options.orderId, {
      provider: adapter.provider,
      ...vaultKeys,
    }),
  );

  let reconciled = false;
  let consignmentId: string | null = null;
  let trackingCode: string | null = null;
  let remoteStatus: ShipmentStatus = "in_review";
  let rawPayload: Record<string, unknown> = {};

  if (claimed.needsReconcile) {
    let existingTracking;
    try {
      existingTracking = await adapter.getTrackingStatus(claimed.credentials, {
        kind: "invoice",
        invoice: claimed.order.orderNumber,
      });
    } catch (error: unknown) {
      // Leave 'dispatching' intact on upstream lookup failure so retry can reconcile safely.
      throw toCourierUpstreamError(
        error,
        "Failed to reconcile courier consignment status.",
      );
    }

    if (existingTracking.found) {
      reconciled = true;
      consignmentId = existingTracking.consignmentId;
      trackingCode = existingTracking.trackingCode;
      remoteStatus = existingTracking.status;
      rawPayload = existingTracking.rawPayload;
    }
  }

  if (!reconciled) {
    try {
      const created = await adapter.createConsignment(claimed.credentials, {
        invoice: claimed.order.orderNumber,
        recipientName: claimed.order.customerName,
        recipientPhone: claimed.order.customerPhone,
        recipientAddress: claimed.order.deliveryAddress,
        codAmountBdt: claimed.codAmountBdt,
        ...(claimed.order.customerNote
          ? { note: claimed.order.customerNote }
          : {}),
      });
      consignmentId = created.consignmentId;
      trackingCode = created.trackingCode;
      remoteStatus = created.status;
      rawPayload = created.rawPayload;
    } catch (error: unknown) {
      if (error instanceof CourierApiError && error.isClientRejection) {
        await withTenant(options.tenantId, (tx) =>
          failCourierDispatch(tx, options.tenantId, {
            orderId: options.orderId,
            shipmentId: claimed.shipmentId,
            leaseToken: claimed.leaseToken,
            errorMessage: error.message,
            actorUserId: options.actorUserId,
          }),
        );
        throw error;
      }
      // Transient 5xx / 8s timeouts keep shipment in 'dispatching' for Sync / stale lease reconciliation.
      throw toCourierUpstreamError(
        error,
        "Steadfast courier dispatch request failed.",
      );
    }
  }

  // TX 2: Fence on active lease token and commit monotonic state updates.
  const finalized = await withTenant(options.tenantId, (tx) =>
    finalizeCourierDispatch(tx, options.tenantId, {
      orderId: options.orderId,
      shipmentId: claimed.shipmentId,
      leaseToken: claimed.leaseToken,
      consignmentId,
      trackingCode,
      remoteStatus,
      rawPayload,
      actorUserId: options.actorUserId,
    }),
  );

  return {
    order: finalized.order,
    shipment: finalized.shipment,
    reconciled,
  };
}

/**
 * Pulls live tracking status from Steadfast outside Postgres and applies
 * monotonic updates inside a short `withTenant()` transaction.
 */
export async function syncShipmentTracking(options: {
  tenantId: string;
  orderId: string;
  actorUserId: string;
  adapter?: CourierAdapter;
}): Promise<SyncedShipmentResult> {
  const adapter = options.adapter ?? new SteadfastCourierAdapter();
  const vaultKeys = readVaultKeyOptions();

  const ctx = await withTenant(options.tenantId, (tx) =>
    getCourierSyncContext(tx, options.tenantId, options.orderId, {
      provider: adapter.provider,
      ...vaultKeys,
    }),
  );

  let trackingResult;
  try {
    trackingResult = await adapter.getTrackingStatus(
      ctx.credentials,
      ctx.shipment.consignmentId
        ? { kind: "consignment", consignmentId: ctx.shipment.consignmentId }
        : { kind: "invoice", invoice: ctx.order.orderNumber },
    );
  } catch (error: unknown) {
    throw toCourierUpstreamError(
      error,
      "Failed to fetch courier tracking status.",
    );
  }

  return withTenant(options.tenantId, (tx) =>
    applyCourierTrackingSync(tx, options.tenantId, {
      orderId: options.orderId,
      shipmentId: ctx.shipment.id,
      nextStatus: trackingResult.found ? trackingResult.status : null,
      ...(trackingResult.found
        ? {
            consignmentId: trackingResult.consignmentId,
            trackingCode: trackingResult.trackingCode,
            rawPayload: trackingResult.rawPayload,
          }
        : {}),
      actorUserId: options.actorUserId,
    }),
  );
}
