"use client";

import Link from "next/link";
import { useState, type SyntheticEvent } from "react";
import {
  formatBdtFromPaisa,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
  type ShipmentStatus,
} from "@haatghor/shared";

export interface SerializedOrderListItem {
  order: {
    id: string;
    orderNumber: string;
    customerName: string;
    customerPhone: string;
    paymentMethod: PaymentMethod;
    paymentStatus: PaymentStatus;
    orderStatus: OrderStatus;
    mfsProvider: string | null;
    mfsTrxId: string | null;
    reservationExpiresAt: string | null;
    latePaymentFlaggedAt: string | null;
    refundedAt: string | null;
    totalPaisa: number;
    createdAt: string;
  };
  isOverdueMfs: boolean;
  activeShipment: {
    id: string;
    status: ShipmentStatus;
    consignmentId: string | null;
    trackingCode: string | null;
  } | null;
}

export function OrdersQueueClient({
  initialItems,
  initialNextCursor,
}: {
  initialItems: SerializedOrderListItem[];
  initialNextCursor: string | null;
}) {
  const [items, setItems] = useState<SerializedOrderListItem[]>(initialItems);
  const [nextCursor, setNextCursor] = useState<string | null>(
    initialNextCursor,
  );
  const [orderStatus, setOrderStatus] = useState<string>("");
  const [paymentStatus, setPaymentStatus] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState<string>("");
  const [latePaymentOnly, setLatePaymentOnly] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function fetchOrders(options?: {
    append?: boolean;
    cursor?: string | null;
    overrides?: {
      orderStatus?: string;
      paymentStatus?: string;
      paymentMethod?: string;
      latePaymentOnly?: boolean;
      q?: string;
    };
  }): Promise<void> {
    setLoading(true);
    setErrorMsg(null);
    try {
      const effectiveOrderStatus =
        options?.overrides?.orderStatus ?? orderStatus;
      const effectivePaymentStatus =
        options?.overrides?.paymentStatus ?? paymentStatus;
      const effectivePaymentMethod =
        options?.overrides?.paymentMethod ?? paymentMethod;
      const effectiveLatePaymentOnly =
        options?.overrides?.latePaymentOnly ?? latePaymentOnly;
      const effectiveQuery = options?.overrides?.q ?? searchQuery;

      const params = new URLSearchParams();
      if (effectiveOrderStatus) {
        params.set("orderStatus", effectiveOrderStatus);
      }
      if (effectivePaymentStatus) {
        params.set("paymentStatus", effectivePaymentStatus);
      }
      if (effectivePaymentMethod) {
        params.set("paymentMethod", effectivePaymentMethod);
      }
      if (effectiveLatePaymentOnly) {
        params.set("latePaymentOnly", "true");
      }
      if (effectiveQuery.trim()) {
        params.set("q", effectiveQuery.trim());
      }
      if (options?.cursor) {
        params.set("cursor", options.cursor);
      }

      const res = await fetch(`/api/dashboard/orders?${params.toString()}`);
      const data = (await res.json()) as {
        items?: SerializedOrderListItem[];
        nextCursor?: string | null;
        error?: string;
      };
      if (!res.ok || !data.items) {
        setErrorMsg(data.error ?? "Failed to load orders.");
        return;
      }

      const fetched = data.items;
      setItems((prev) => (options?.append ? [...prev, ...fetched] : fetched));
      setNextCursor(data.nextCursor ?? null);
    } finally {
      setLoading(false);
    }
  }

  function handleSearchSubmit(e: SyntheticEvent): void {
    e.preventDefault();
    void fetchOrders({ append: false });
  }

  return (
    <div className="space-y-4">
      <form
        onSubmit={handleSearchSubmit}
        className="grid gap-3 rounded-xl border border-[#E5E0D8] bg-white p-4 sm:grid-cols-2 lg:grid-cols-5"
      >
        <input
          type="text"
          data-testid="orders-search-input"
          placeholder="Order #, Phone, or TrxID"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
          }}
          className="rounded-lg border border-[#E5E0D8] px-3 py-2 text-xs lg:col-span-2"
        />

        <select
          data-testid="orders-filter-status"
          value={orderStatus}
          onChange={(e) => {
            const next = e.target.value;
            setOrderStatus(next);
            void fetchOrders({ overrides: { orderStatus: next } });
          }}
          className="rounded-lg border border-[#E5E0D8] px-2.5 py-2 text-xs"
        >
          <option value="">All Order Statuses</option>
          {ORDER_STATUSES.map((status) => (
            <option key={status} value={status}>
              {status}
            </option>
          ))}
        </select>

        <select
          data-testid="orders-filter-payment-status"
          value={paymentStatus}
          onChange={(e) => {
            const next = e.target.value;
            setPaymentStatus(next);
            void fetchOrders({ overrides: { paymentStatus: next } });
          }}
          className="rounded-lg border border-[#E5E0D8] px-2.5 py-2 text-xs"
        >
          <option value="">All Payment Statuses</option>
          {PAYMENT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {status}
            </option>
          ))}
        </select>

        <div className="flex gap-2">
          <select
            data-testid="orders-filter-method"
            value={paymentMethod}
            onChange={(e) => {
              const next = e.target.value;
              setPaymentMethod(next);
              void fetchOrders({ overrides: { paymentMethod: next } });
            }}
            className="flex-1 rounded-lg border border-[#E5E0D8] px-2.5 py-2 text-xs"
          >
            <option value="">All Methods</option>
            {PAYMENT_METHODS.map((method) => (
              <option key={method} value={method}>
                {method}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex min-h-[40px] items-center rounded-lg bg-[#0F5D45] px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50"
          >
            Filter
          </button>
        </div>

        <label className="flex items-center gap-2 text-xs font-medium sm:col-span-2 lg:col-span-5">
          <input
            type="checkbox"
            data-testid="orders-filter-late-payment"
            checked={latePaymentOnly}
            onChange={(e) => {
              const next = e.target.checked;
              setLatePaymentOnly(next);
              void fetchOrders({ overrides: { latePaymentOnly: next } });
            }}
          />
          <span>Late Payment — Refund Required Only</span>
        </label>
      </form>

      {errorMsg && (
        <p className="text-xs font-medium text-red-700">{errorMsg}</p>
      )}

      <div className="overflow-x-auto rounded-xl border border-[#E5E0D8] bg-white">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#E5E0D8] bg-[#FAF7F2] text-[#16211D]/70">
            <tr>
              <th className="px-4 py-3 font-semibold">Order</th>
              <th className="px-4 py-3 font-semibold">Customer</th>
              <th className="px-4 py-3 font-semibold">Payment</th>
              <th className="px-4 py-3 font-semibold">Fulfillment</th>
              <th className="px-4 py-3 font-semibold">Total</th>
              <th className="px-4 py-3 font-semibold">Courier</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5E0D8]">
            {items.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="px-4 py-8 text-center text-sm text-[#16211D]/60"
                >
                  No orders match the selected filters.
                </td>
              </tr>
            ) : (
              items.map((item) => {
                const { order, isOverdueMfs, activeShipment } = item;
                return (
                  <tr
                    key={order.id}
                    data-testid={`order-row-${order.orderNumber}`}
                    className="hover:bg-[#FAF7F2]/60"
                  >
                    <td className="px-4 py-3">
                      <Link
                        href={`/orders/${order.id}`}
                        className="inline-flex min-h-[40px] items-center font-mono font-semibold text-[#0F5D45] underline"
                      >
                        {order.orderNumber}
                      </Link>
                      <p className="mt-0.5 text-[11px] text-[#16211D]/60">
                        {new Date(order.createdAt).toLocaleString()}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium">{order.customerName}</p>
                      <p className="font-mono text-[11px] text-[#16211D]/70">
                        {order.customerPhone}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-stone-100 px-2 py-0.5 font-medium uppercase">
                          {order.paymentMethod === "byog_sslcommerz"
                            ? "SSLCommerz"
                            : order.paymentMethod === "manual_mfs"
                              ? order.mfsProvider ?? "mfs"
                              : "cod"}
                        </span>
                        <span
                          className={`rounded px-2 py-0.5 font-medium ${
                            order.paymentStatus === "paid"
                              ? "bg-emerald-100 text-emerald-900"
                              : order.paymentStatus === "pending_verification" ||
                                  order.paymentStatus === "pending_payment"
                                ? "bg-amber-100 text-amber-900"
                                : order.paymentStatus === "rejected"
                                  ? "bg-red-100 text-red-900"
                                  : order.paymentStatus === "refunded"
                                    ? "bg-purple-100 text-purple-900"
                                    : "bg-stone-100 text-stone-800"
                          }`}
                        >
                          {order.paymentStatus}
                        </span>
                        {order.latePaymentFlaggedAt !== null &&
                          order.paymentStatus === "paid" && (
                            <span
                              data-testid="order-late-payment-badge"
                              className="rounded bg-amber-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                            >
                              Late Payment — Refund Required
                            </span>
                          )}
                        {isOverdueMfs && (
                          <span
                            data-testid="order-overdue-badge"
                            className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                          >
                            Overdue (&gt;120m)
                          </span>
                        )}
                      </div>
                      {order.mfsTrxId && (
                        <p className="mt-1 font-mono text-[11px] text-[#16211D]/70">
                          TrxID: {order.mfsTrxId}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded-full border border-[#E5E0D8] px-2.5 py-0.5 font-medium">
                        {order.orderStatus}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-semibold tabular-nums">
                      {formatBdtFromPaisa(order.totalPaisa, "en")}
                    </td>
                    <td className="px-4 py-3">
                      {activeShipment ? (
                        <div>
                          <span className="font-medium">
                            {activeShipment.status}
                          </span>
                          {activeShipment.trackingCode && (
                            <p className="font-mono text-[11px] text-[#16211D]/70">
                              {activeShipment.trackingCode}
                            </p>
                          )}
                        </div>
                      ) : (
                        <span className="text-[#16211D]/50">Not dispatched</span>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {nextCursor && (
        <div className="flex justify-center">
          <button
            type="button"
            disabled={loading}
            onClick={() => {
              void fetchOrders({ append: true, cursor: nextCursor });
            }}
            className="rounded-lg border border-[#E5E0D8] bg-white px-4 py-2 text-xs font-medium hover:bg-[#FAF7F2] disabled:opacity-50"
          >
            {loading ? "Loading..." : "Load More Orders"}
          </button>
        </div>
      )}
    </div>
  );
}
