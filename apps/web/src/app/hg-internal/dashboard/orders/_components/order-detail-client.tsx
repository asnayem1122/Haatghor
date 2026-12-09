"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  formatBdtFromPaisa,
  type DeliveryZone,
  type MerchantOrderTransitionAction,
  type OrderActorRole,
  type OrderEventActor,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
  type ShipmentStatus,
} from "@haatghor/shared";
import { OrderPrintInvoice } from "./order-print-invoice";

export interface SerializedOrderDetail {
  order: {
    id: string;
    orderNumber: string;
    customerName: string;
    customerPhone: string;
    deliveryZone: DeliveryZone;
    deliveryAddress: string;
    customerNote: string;
    paymentMethod: PaymentMethod;
    paymentStatus: PaymentStatus;
    orderStatus: OrderStatus;
    mfsProvider: string | null;
    mfsReceiverNumber: string | null;
    mfsSenderPhone: string | null;
    mfsTrxId: string | null;
    mfsVerifiedAt: string | null;
    reservationExpiresAt: string | null;
    gatewayProvider: string | null;
    gatewayTranId: string | null;
    gatewayValId: string | null;
    latePaymentFlaggedAt: string | null;
    refundedAt: string | null;
    restockedAt: string | null;
    couponCode: string | null;
    subtotalPaisa: number;
    bundleDiscountPaisa: number;
    couponDiscountPaisa: number;
    deliveryFeePaisa: number;
    totalPaisa: number;
    createdAt: string;
  };
  items: Array<{
    id: string;
    productTitleEn: string;
    variantTitle: string;
    sku: string;
    qty: number;
    unitPricePaisa: number;
    bundleDiscountPaisa: number;
    lineTotalPaisa: number;
  }>;
  shipments: Array<{
    id: string;
    provider: string;
    status: ShipmentStatus;
    consignmentId: string | null;
    trackingCode: string | null;
    codAmountPaisa: number;
    createdAt: string;
    lastSyncedAt: string | null;
    lastWebhookAt: string | null;
  }>;
  events: Array<{
    id: string;
    actorType: OrderEventActor;
    actorUserId: string | null;
    eventType: string;
    metadataJson: Record<string, unknown>;
    createdAt: string;
  }>;
  isOverdueMfs: boolean;
}

export function OrderDetailClient({
  initialDetail,
  storeProfile,
  role,
  tenantStatus,
}: {
  initialDetail: SerializedOrderDetail;
  storeProfile: {
    displayName: string;
    logoUrl: string | null;
    supportPhone: string | null;
    storeAddress: string;
  };
  role: OrderActorRole;
  tenantStatus: "active" | "suspended";
}) {
  const router = useRouter();
  const [detail, setDetail] = useState<SerializedOrderDetail>(initialDetail);
  const [reason, setReason] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  const { order, items, shipments, events, isOverdueMfs } = detail;
  const isActiveTenant = tenantStatus === "active";
  const isManagerOrOwner = role === "owner" || role === "manager";
  const activeShipment = shipments.find(
    (s) => s.status !== "cancelled" && s.status !== "dispatch_failed",
  );
  const latestTrackingCode =
    activeShipment?.trackingCode ?? shipments[0]?.trackingCode ?? null;

  const canConfirmCod =
    isActiveTenant &&
    isManagerOrOwner &&
    order.paymentMethod === "cod" &&
    order.orderStatus === "pending";

  const canVerifyOrRejectMfs =
    isActiveTenant &&
    isManagerOrOwner &&
    order.paymentMethod === "manual_mfs" &&
    order.paymentStatus === "pending_verification" &&
    order.orderStatus === "pending";

  const canPack =
    isActiveTenant &&
    order.orderStatus === "confirmed" &&
    (order.paymentMethod === "cod" || order.paymentStatus === "paid");

  const isByogReservationActive =
    order.paymentMethod === "byog_sslcommerz" &&
    order.paymentStatus === "pending_payment" &&
    order.orderStatus === "pending" &&
    order.reservationExpiresAt !== null &&
    new Date(order.reservationExpiresAt).getTime() > Date.now();

  const canCancel =
    isActiveTenant &&
    isManagerOrOwner &&
    order.paymentStatus !== "pending_verification" &&
    !isByogReservationActive &&
    ["pending", "confirmed", "packed"].includes(order.orderStatus) &&
    !activeShipment &&
    order.restockedAt === null;

  const canMarkRefunded =
    isActiveTenant &&
    isManagerOrOwner &&
    order.paymentMethod === "byog_sslcommerz" &&
    order.paymentStatus === "paid" &&
    (order.orderStatus === "cancelled" || order.orderStatus === "returned");

  const hasLatePaymentAlert =
    order.latePaymentFlaggedAt !== null && order.paymentStatus === "paid";

  const canConfirmReturn =
    isActiveTenant &&
    isManagerOrOwner &&
    order.orderStatus === "returned" &&
    order.restockedAt === null;

  const canMarkCodPaid =
    isActiveTenant &&
    isManagerOrOwner &&
    order.paymentMethod === "cod" &&
    order.paymentStatus === "unpaid" &&
    order.orderStatus === "delivered";

  const canDispatch =
    isActiveTenant &&
    isManagerOrOwner &&
    order.orderStatus === "packed" &&
    (order.paymentMethod === "cod" || order.paymentStatus === "paid") &&
    (!activeShipment || activeShipment.status === "dispatching");

  const canSyncTracking =
    isActiveTenant && isManagerOrOwner && shipments.length > 0;

  async function refreshOrderDetail(): Promise<void> {
    const res = await fetch(`/api/dashboard/orders/${order.id}`);
    if (res.ok) {
      const data = (await res.json()) as { detail?: SerializedOrderDetail };
      if (data.detail) {
        setDetail(data.detail);
      }
    }
    router.refresh();
  }

  async function runTransition(
    action: MerchantOrderTransitionAction,
    label: string,
  ): Promise<void> {
    setBusyAction(action);
    setFeedback(null);
    try {
      const trimmedReason = reason.trim();
      const res = await fetch(`/api/dashboard/orders/${order.id}/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          ...(trimmedReason ? { reason: trimmedReason } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFeedback({
          ok: false,
          text: data.error ?? `Action "${label}" failed.`,
        });
        return;
      }
      setReason("");
      await refreshOrderDetail();
      setFeedback({ ok: true, text: `${label} succeeded.` });
    } finally {
      setBusyAction(null);
    }
  }

  async function runDispatch(): Promise<void> {
    setBusyAction("dispatch");
    setFeedback(null);
    try {
      const res = await fetch(`/api/dashboard/orders/${order.id}/dispatch`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFeedback({
          ok: false,
          text: data.error ?? "Courier dispatch failed.",
        });
        return;
      }
      await refreshOrderDetail();
      setFeedback({ ok: true, text: "Dispatched via Steadfast courier." });
    } finally {
      setBusyAction(null);
    }
  }

  async function runSyncTracking(): Promise<void> {
    setBusyAction("sync_tracking");
    setFeedback(null);
    try {
      const res = await fetch(
        `/api/dashboard/orders/${order.id}/sync-tracking`,
        { method: "POST" },
      );
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        updated?: boolean;
      };
      if (!res.ok) {
        setFeedback({
          ok: false,
          text: data.error ?? "Tracking sync failed.",
        });
        return;
      }
      await refreshOrderDetail();
      setFeedback({
        ok: true,
        text: data.updated
          ? "Shipment status synced from Steadfast."
          : "Shipment status already up to date.",
      });
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <>
      <div className="space-y-6 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link
              href="/orders"
              className="text-xs font-medium text-[#0F5D45] underline"
            >
              &larr; Back to Orders
            </Link>
            <h1
              data-testid="order-detail-number"
              className="mt-1 font-mono text-2xl font-semibold"
            >
              {order.orderNumber}
            </h1>
            <div className="mt-2 flex flex-wrap gap-2 text-xs font-semibold">
              <span
                data-testid="order-detail-status"
                className="rounded-full bg-[#0F5D45] px-3 py-1 text-white"
              >
                Order: {order.orderStatus}
              </span>
              <span
                data-testid="order-detail-payment-status"
                className="rounded-full border border-[#E5E0D8] bg-white px-3 py-1"
              >
                Payment: {order.paymentStatus} ({order.paymentMethod})
              </span>
              {order.restockedAt && (
                <span
                  data-testid="order-detail-restocked-badge"
                  className="rounded-full bg-stone-200 px-3 py-1 text-stone-800"
                >
                  Restocked
                </span>
              )}
              {isOverdueMfs && (
                <span className="rounded-full bg-red-600 px-3 py-1 text-white">
                  Overdue MFS Verification (&gt;120m)
                </span>
              )}
              {hasLatePaymentAlert && (
                <span
                  data-testid="order-detail-late-payment-alert"
                  className="rounded-full bg-amber-600 px-3 py-1 text-white"
                >
                  Late Payment — Refund Required
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            data-testid="order-print-btn"
            onClick={() => {
              window.print();
            }}
            className="rounded-lg border border-[#E5E0D8] bg-white px-4 py-2 text-xs font-medium hover:bg-[#FAF7F2]"
          >
            Print Invoice / Slip
          </button>
        </div>

        <section className="space-y-3 rounded-xl border border-[#E5E0D8] bg-white p-5">
          <h2 className="text-sm font-semibold">Fulfillment Actions</h2>

          {isManagerOrOwner && (
            <input
              type="text"
              data-testid="order-action-reason"
              placeholder="Optional internal reason / note (for reject or cancel)"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
              }}
              className="w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-xs"
            />
          )}

          <div className="flex flex-wrap gap-2">
            {canConfirmCod && (
              <button
                type="button"
                data-testid="action-confirm-cod"
                disabled={busyAction !== null}
                onClick={() => {
                  void runTransition("confirm", "Confirm COD Order");
                }}
                className="rounded-lg bg-[#0F5D45] px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50"
              >
                Confirm COD Order
              </button>
            )}

            {canVerifyOrRejectMfs && (
              <>
                <button
                  type="button"
                  data-testid="action-verify-mfs"
                  disabled={busyAction !== null}
                  onClick={() => {
                    void runTransition("verify_mfs", "Verify MFS Payment");
                  }}
                  className="rounded-lg bg-[#0F5D45] px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50"
                >
                  Verify MFS Payment
                </button>
                <button
                  type="button"
                  data-testid="action-reject-mfs"
                  disabled={busyAction !== null}
                  onClick={() => {
                    void runTransition("reject_mfs", "Reject MFS & Restock");
                  }}
                  className="rounded-lg border border-red-300 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-800 disabled:opacity-50"
                >
                  Reject MFS &amp; Restock
                </button>
              </>
            )}

            {canPack && (
              <button
                type="button"
                data-testid="action-pack"
                disabled={busyAction !== null}
                onClick={() => {
                  void runTransition("pack", "Mark Packed");
                }}
                className="rounded-lg bg-[#0F5D45] px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50"
              >
                Mark Packed
              </button>
            )}

            {canDispatch && (
              <button
                type="button"
                data-testid="action-dispatch"
                disabled={busyAction !== null}
                onClick={() => {
                  void runDispatch();
                }}
                className="rounded-lg bg-indigo-700 px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50"
              >
                {busyAction === "dispatch"
                  ? "Dispatching..."
                  : "Dispatch via Steadfast"}
              </button>
            )}

            {canSyncTracking && (
              <button
                type="button"
                data-testid="action-sync-tracking"
                disabled={busyAction !== null}
                onClick={() => {
                  void runSyncTracking();
                }}
                className="rounded-lg border border-[#E5E0D8] bg-[#FAF7F2] px-3.5 py-2 text-xs font-medium hover:bg-stone-100 disabled:opacity-50"
              >
                Sync Tracking
              </button>
            )}

            {canMarkCodPaid && (
              <button
                type="button"
                data-testid="action-mark-cod-paid"
                disabled={busyAction !== null}
                onClick={() => {
                  void runTransition("mark_cod_paid", "Mark COD Paid");
                }}
                className="rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50"
              >
                Mark COD Paid
              </button>
            )}

            {canConfirmReturn && (
              <button
                type="button"
                data-testid="action-confirm-return"
                disabled={busyAction !== null}
                onClick={() => {
                  void runTransition(
                    "confirm_return",
                    "Confirm Return & Restock",
                  );
                }}
                className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900 disabled:opacity-50"
              >
                Confirm Return &amp; Restock
              </button>
            )}

            {canMarkRefunded && (
              <button
                type="button"
                data-testid="action-mark-refunded"
                disabled={busyAction !== null}
                onClick={() => {
                  void runTransition(
                    "mark_refunded",
                    "Confirm Refund Issued in SSLCommerz Portal",
                  );
                }}
                className="rounded-lg bg-amber-700 px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50"
              >
                Confirm Refund Issued in SSLCommerz Portal
              </button>
            )}

            {isByogReservationActive && isManagerOrOwner && (
              <button
                type="button"
                data-testid="action-cancel-locked"
                disabled
                title="Cannot cancel an unpaid SSLCommerz order while its 20-minute payment reservation is active."
                className="cursor-not-allowed rounded-lg border border-stone-300 bg-stone-100 px-3.5 py-2 text-xs font-medium text-stone-500"
              >
                Cancel &amp; Restock (20m Payment Hold Active)
              </button>
            )}

            {canCancel && (
              <button
                type="button"
                data-testid="action-cancel"
                disabled={busyAction !== null}
                onClick={() => {
                  void runTransition("cancel", "Cancel & Restock");
                }}
                className="rounded-lg border border-red-300 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-800 disabled:opacity-50"
              >
                Cancel &amp; Restock
              </button>
            )}
          </div>

          {feedback && (
            <p
              data-testid="order-action-feedback"
              className={`text-xs font-medium ${
                feedback.ok ? "text-[#0F5D45]" : "text-red-700"
              }`}
            >
              {feedback.text}
            </p>
          )}
        </section>

        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-2 rounded-xl border border-[#E5E0D8] bg-white p-5 text-xs">
            <h2 className="text-sm font-semibold">Customer & Payment</h2>
            <p>
              <strong>Name:</strong> {order.customerName}
            </p>
            <p>
              <strong>Phone:</strong>{" "}
              <span className="font-mono">{order.customerPhone}</span>
            </p>
            <p>
              <strong>Zone:</strong> {order.deliveryZone}
            </p>
            <p>
              <strong>Address:</strong> {order.deliveryAddress}
            </p>
            {order.customerNote && (
              <p>
                <strong>Note:</strong> {order.customerNote}
              </p>
            )}
            {order.paymentMethod === "manual_mfs" && (
              <div className="mt-3 rounded-lg border border-[#E5E0D8] bg-[#FAF7F2] p-3">
                <p className="font-semibold uppercase">
                  MFS: {order.mfsProvider}
                </p>
                <p>
                  Receiver:{" "}
                  <span className="font-mono">{order.mfsReceiverNumber}</span>
                </p>
                <p>
                  Sender:{" "}
                  <span className="font-mono">{order.mfsSenderPhone}</span>
                </p>
                <p>
                  TrxID:{" "}
                  <strong className="font-mono">{order.mfsTrxId}</strong>
                </p>
              </div>
            )}
            {order.paymentMethod === "byog_sslcommerz" && (
              <div className="mt-3 rounded-lg border border-[#E5E0D8] bg-[#FAF7F2] p-3">
                <p className="font-semibold">Online Gateway: SSLCommerz</p>
                {order.gatewayTranId && (
                  <p>
                    Tran ID:{" "}
                    <span className="font-mono">{order.gatewayTranId}</span>
                  </p>
                )}
                {order.gatewayValId && (
                  <p>
                    Val ID:{" "}
                    <strong className="font-mono">{order.gatewayValId}</strong>
                  </p>
                )}
                {order.reservationExpiresAt && (
                  <p>
                    Reservation Expires:{" "}
                    <span className="font-mono">
                      {new Date(order.reservationExpiresAt).toLocaleString()}
                    </span>
                  </p>
                )}
                {order.refundedAt && (
                  <p>
                    Refunded At:{" "}
                    <span className="font-mono">
                      {new Date(order.refundedAt).toLocaleString()}
                    </span>
                  </p>
                )}
              </div>
            )}
          </section>

          <section className="space-y-2 rounded-xl border border-[#E5E0D8] bg-white p-5 text-xs">
            <h2 className="text-sm font-semibold">Shipments & Tracking</h2>
            {shipments.length === 0 ? (
              <p className="text-[#16211D]/60">No courier shipments yet.</p>
            ) : (
              <div className="space-y-2">
                {shipments.map((s) => (
                  <div
                    key={s.id}
                    data-testid="shipment-card"
                    className="rounded-lg border border-[#E5E0D8] bg-[#FAF7F2] p-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold uppercase">
                        {s.provider} · {s.status}
                      </span>
                      <span className="tabular-nums">
                        COD: {formatBdtFromPaisa(s.codAmountPaisa, "en")}
                      </span>
                    </div>
                    {s.consignmentId && (
                      <p className="mt-1 font-mono">
                        Consignment: {s.consignmentId}
                      </p>
                    )}
                    {s.trackingCode && (
                      <p
                        data-testid="shipment-tracking-code"
                        className="font-mono font-semibold"
                      >
                        Tracking: {s.trackingCode}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <section className="rounded-xl border border-[#E5E0D8] bg-white p-5 text-xs">
          <h2 className="mb-3 text-sm font-semibold">Order Items & Totals</h2>
          <div className="divide-y divide-[#E5E0D8]">
            {items.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between py-2"
              >
                <div>
                  <p className="font-semibold">{item.productTitleEn}</p>
                  <p className="text-[#16211D]/70">
                    {item.variantTitle} · <span className="font-mono">{item.sku}</span> · Qty {item.qty}
                  </p>
                </div>
                <span className="font-semibold tabular-nums">
                  {formatBdtFromPaisa(item.lineTotalPaisa, "en")}
                </span>
              </div>
            ))}
          </div>
          <div className="mt-3 space-y-1 border-t border-[#E5E0D8] pt-3">
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span className="tabular-nums">
                {formatBdtFromPaisa(order.subtotalPaisa, "en")}
              </span>
            </div>
            {order.bundleDiscountPaisa > 0 && (
              <div className="flex justify-between text-emerald-800">
                <span>Bundle Discount</span>
                <span className="tabular-nums">
                  -{formatBdtFromPaisa(order.bundleDiscountPaisa, "en")}
                </span>
              </div>
            )}
            {order.couponDiscountPaisa > 0 && (
              <div className="flex justify-between text-emerald-800">
                <span>Coupon ({order.couponCode ?? ""})</span>
                <span className="tabular-nums">
                  -{formatBdtFromPaisa(order.couponDiscountPaisa, "en")}
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span>Delivery Fee</span>
              <span className="tabular-nums">
                {formatBdtFromPaisa(order.deliveryFeePaisa, "en")}
              </span>
            </div>
            <div className="flex justify-between border-t border-[#E5E0D8] pt-2 text-sm font-bold">
              <span>Total</span>
              <span className="tabular-nums">
                {formatBdtFromPaisa(order.totalPaisa, "en")}
              </span>
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-[#E5E0D8] bg-white p-5 text-xs">
          <h2 className="mb-3 text-sm font-semibold">Audit Timeline</h2>
          <div className="space-y-2">
            {events.map((ev) => (
              <div
                key={ev.id}
                data-testid={`order-event-${ev.eventType}`}
                className="flex items-start justify-between border-b border-[#E5E0D8] pb-2 last:border-b-0"
              >
                <div>
                  <span className="font-mono font-semibold">{ev.eventType}</span>{" "}
                  <span className="text-[#16211D]/60">({ev.actorType})</span>
                </div>
                <span className="text-[#16211D]/60">
                  {new Date(ev.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      <OrderPrintInvoice
        store={storeProfile}
        order={order}
        items={items}
        trackingCode={latestTrackingCode}
      />
    </>
  );
}
