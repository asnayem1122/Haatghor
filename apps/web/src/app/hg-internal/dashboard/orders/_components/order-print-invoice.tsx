"use client";

import Image from "next/image";
import {
  computeCourierCodAmountPaisa,
  formatBdtFromPaisa,
  type DeliveryZone,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
} from "@haatghor/shared";

export interface PrintInvoiceOrder {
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
  mfsTrxId: string | null;
  couponCode: string | null;
  subtotalPaisa: number;
  bundleDiscountPaisa: number;
  couponDiscountPaisa: number;
  deliveryFeePaisa: number;
  totalPaisa: number;
  createdAt: string;
}

export interface PrintInvoiceItem {
  id: string;
  productTitleEn: string;
  variantTitle: string;
  sku: string;
  qty: number;
  unitPricePaisa: number;
  lineTotalPaisa: number;
}

export function OrderPrintInvoice({
  store,
  order,
  items,
  trackingCode,
}: {
  store: {
    displayName: string;
    logoUrl: string | null;
    supportPhone: string | null;
    storeAddress: string;
  };
  order: PrintInvoiceOrder;
  items: PrintInvoiceItem[];
  trackingCode: string | null;
}) {
  const codCollectiblePaisa = computeCourierCodAmountPaisa(
    order.totalPaisa,
    order.paymentStatus,
  );

  return (
    <section
      data-testid="order-print-invoice"
      className="hidden print:block print:w-full print:max-w-[190mm] print:p-2 print:text-xs print:text-black"
    >
      <header className="flex items-start justify-between border-b border-black pb-3">
        <div className="flex items-center gap-3">
          {store.logoUrl && (
            <Image
              src={store.logoUrl}
              alt={store.displayName}
              width={48}
              height={48}
              className="h-12 w-12 object-contain"
            />
          )}
          <div>
            <h1 className="text-lg font-bold">{store.displayName}</h1>
            {store.storeAddress && (
              <p className="text-[11px]">{store.storeAddress}</p>
            )}
            {store.supportPhone && (
              <p className="font-mono text-[11px]">
                Support: {store.supportPhone}
              </p>
            )}
          </div>
        </div>
        <div className="text-right">
          <p className="text-sm font-bold">INVOICE / PACKING SLIP</p>
          <p className="font-mono font-semibold">{order.orderNumber}</p>
          <p className="text-[11px]">
            {new Date(order.createdAt).toLocaleString()}
          </p>
        </div>
      </header>

      <div className="mt-3 grid grid-cols-2 gap-4 border-b border-black pb-3">
        <div>
          <p className="font-bold uppercase">Recipient</p>
          <p className="font-semibold">{order.customerName}</p>
          <p className="font-mono">{order.customerPhone}</p>
          <p>Zone: {order.deliveryZone}</p>
          <p>{order.deliveryAddress}</p>
          {order.customerNote && (
            <p className="mt-1 italic">Note: {order.customerNote}</p>
          )}
        </div>
        <div>
          <p className="font-bold uppercase">Payment & Dispatch</p>
          <p>Method: {order.paymentMethod.toUpperCase()}</p>
          <p>Payment Status: {order.paymentStatus}</p>
          {order.mfsProvider && order.mfsTrxId && (
            <p className="font-mono">
              MFS: {order.mfsProvider.toUpperCase()} · {order.mfsTrxId}
            </p>
          )}
          <p className="font-semibold" data-testid="print-invoice-cod-collect">
            {order.paymentStatus === "unpaid"
              ? `COD Collect: ${formatBdtFromPaisa(codCollectiblePaisa, "en")}`
              : `COD Collect: ${formatBdtFromPaisa(0, "en")} (Non-COD / ${order.paymentStatus})`}
          </p>
          {trackingCode && (
            <p className="font-mono font-semibold">Tracking: {trackingCode}</p>
          )}
        </div>
      </div>

      <table className="mt-3 w-full border-collapse text-left text-[11px]">
        <thead>
          <tr className="border-b border-black">
            <th className="py-1.5">Item</th>
            <th className="py-1.5">SKU</th>
            <th className="py-1.5 text-right">Qty</th>
            <th className="py-1.5 text-right">Price</th>
            <th className="py-1.5 text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id} className="border-b border-neutral-300">
              <td className="py-1.5">
                <span className="font-semibold">{item.productTitleEn}</span>{" "}
                <span>({item.variantTitle})</span>
              </td>
              <td className="py-1.5 font-mono">{item.sku}</td>
              <td className="py-1.5 text-right tabular-nums">{item.qty}</td>
              <td className="py-1.5 text-right tabular-nums">
                {formatBdtFromPaisa(item.unitPricePaisa, "en")}
              </td>
              <td className="py-1.5 text-right font-semibold tabular-nums">
                {formatBdtFromPaisa(item.lineTotalPaisa, "en")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-3 ml-auto max-w-xs space-y-1 text-right text-[11px]">
        <div className="flex justify-between">
          <span>Subtotal</span>
          <span className="tabular-nums">
            {formatBdtFromPaisa(order.subtotalPaisa, "en")}
          </span>
        </div>
        {order.bundleDiscountPaisa > 0 && (
          <div className="flex justify-between">
            <span>Bundle Discount</span>
            <span className="tabular-nums">
              -{formatBdtFromPaisa(order.bundleDiscountPaisa, "en")}
            </span>
          </div>
        )}
        {order.couponDiscountPaisa > 0 && (
          <div className="flex justify-between">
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
        <div className="flex justify-between border-t border-black pt-1 text-sm font-bold">
          <span>Total</span>
          <span className="tabular-nums">
            {formatBdtFromPaisa(order.totalPaisa, "en")}
          </span>
        </div>
      </div>
    </section>
  );
}
