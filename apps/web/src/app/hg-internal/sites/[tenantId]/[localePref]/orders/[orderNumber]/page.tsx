import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import {
  getOrderReceiptByNumber,
  verifyReceiptToken,
  withTenant,
} from "@haatghor/db";
import {
  formatBdtFromPaisa,
  pickLocalizedText,
  STOREFRONT_COPY,
} from "@haatghor/shared";
import { STOREFRONT_THEME_TOKENS } from "@haatghor/ui";
import { requireActiveStorefrontContext } from "@/lib/storefront-context";

export function generateMetadata(): Metadata {
  return {
    robots: {
      index: false,
      follow: false,
    },
    referrer: "no-referrer",
  };
}

async function OrderReceiptContent({
  params,
  searchParams,
}: {
  params: Promise<{
    tenantId: string;
    localePref: string;
    orderNumber: string;
  }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const { tenantId, localePref, orderNumber } = await params;
  const { token } = await searchParams;
  const ctx = await requireActiveStorefrontContext(tenantId, localePref);

  const record = await withTenant(ctx.tenantId, (tx) =>
    getOrderReceiptByNumber(tx, ctx.tenantId, orderNumber),
  );

  if (
    !record ||
    !verifyReceiptToken(token, record.order.receiptTokenHash)
  ) {
    notFound();
  }

  const copy = STOREFRONT_COPY[ctx.effectiveLocale];
  const tokens = STOREFRONT_THEME_TOKENS[ctx.themePreset];
  const { order, items } = record;
  const deliveryZoneLabel =
    (copy.deliveryZones as Record<string, string>)[order.deliveryZone] ??
    order.deliveryZone;

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div
        className="space-y-2 border p-6"
        style={{
          backgroundColor: "var(--hg-surface-muted)",
          borderColor: "var(--hg-border)",
          borderRadius: "var(--hg-card-radius)",
        }}
      >
        <h1
          className={`text-2xl sm:text-3xl ${tokens.headingClass}`}
          style={{
            color: "var(--hg-ink)",
            fontFamily: "var(--hg-font-display)",
          }}
        >
          {copy.receipt.title}
        </h1>
        <p className="text-sm font-semibold" style={{ color: "var(--hg-ink)" }}>
          {copy.receipt.orderNumber}:{" "}
          <span data-testid="receipt-order-number" className="font-mono">
            {order.orderNumber}
          </span>
        </p>
        <div className="flex flex-wrap gap-2 pt-1 text-xs font-semibold">
          <span
            className="rounded-full px-3 py-1"
            style={{
              backgroundColor: "var(--hg-accent)",
              color: "var(--hg-accent-fg)",
            }}
          >
            {copy.receipt.statusPending}
          </span>
          <span
            className="rounded-full border px-3 py-1"
            style={{
              backgroundColor: "var(--hg-surface)",
              borderColor: "var(--hg-border)",
              color: "var(--hg-ink)",
            }}
          >
            {copy.receipt.paymentUnpaidCod}
          </span>
        </div>
      </div>

      {/* Delivery Details */}
      <section
        className="space-y-1.5 border p-5 text-sm"
        style={{
          backgroundColor: "var(--hg-surface)",
          borderColor: "var(--hg-border)",
          borderRadius: "var(--hg-card-radius)",
        }}
      >
        <h2 className="font-semibold" style={{ color: "var(--hg-ink)" }}>
          {copy.receipt.deliveryDetails}
        </h2>
        <p>{order.customerName}</p>
        <p className="font-mono">{order.customerPhone}</p>
        <p>{deliveryZoneLabel}</p>
        <p style={{ color: "var(--hg-ink-muted)" }}>{order.deliveryAddress}</p>
        {order.customerNote ? (
          <p className="text-xs" style={{ color: "var(--hg-ink-muted)" }}>
            {order.customerNote}
          </p>
        ) : null}
      </section>

      {/* Items & Totals */}
      <section
        className="space-y-4 border p-5"
        style={{
          backgroundColor: "var(--hg-surface)",
          borderColor: "var(--hg-border)",
          borderRadius: "var(--hg-card-radius)",
        }}
      >
        <h2 className="text-sm font-semibold" style={{ color: "var(--hg-ink)" }}>
          {copy.receipt.itemsTitle}
        </h2>

        <div className="divide-y" style={{ borderColor: "var(--hg-border)" }}>
          {items.map((item) => (
            <div
              key={item.id}
              className="flex items-start justify-between gap-4 py-3 text-sm"
            >
              <div>
                <p className="font-medium" style={{ color: "var(--hg-ink)" }}>
                  {pickLocalizedText(
                    ctx.effectiveLocale,
                    item.productTitleEn,
                    item.productTitleBn,
                  )}
                </p>
                <p className="text-xs" style={{ color: "var(--hg-ink-muted)" }}>
                  {item.variantTitle} · {copy.receipt.qtyLabel}: {item.qty}
                </p>
              </div>
              <span className="font-semibold tabular-nums">
                {formatBdtFromPaisa(item.lineTotalPaisa, ctx.effectiveLocale)}
              </span>
            </div>
          ))}
        </div>

        <div
          className="space-y-1.5 border-t pt-3 text-sm"
          style={{ borderColor: "var(--hg-border)" }}
        >
          <div className="flex justify-between">
            <span style={{ color: "var(--hg-ink-muted)" }}>
              {copy.cart.subtotal}
            </span>
            <span className="tabular-nums">
              {formatBdtFromPaisa(order.subtotalPaisa, ctx.effectiveLocale)}
            </span>
          </div>
          {order.bundleDiscountPaisa > 0 ? (
            <div className="flex justify-between text-emerald-800">
              <span>{copy.cart.bundleDiscount}</span>
              <span className="tabular-nums">
                -
                {formatBdtFromPaisa(
                  order.bundleDiscountPaisa,
                  ctx.effectiveLocale,
                )}
              </span>
            </div>
          ) : null}
          {order.couponDiscountPaisa > 0 ? (
            <div className="flex justify-between text-emerald-800">
              <span>
                {copy.cart.couponDiscount} ({order.couponCode})
              </span>
              <span className="tabular-nums">
                -
                {formatBdtFromPaisa(
                  order.couponDiscountPaisa,
                  ctx.effectiveLocale,
                )}
              </span>
            </div>
          ) : null}
          <div className="flex justify-between">
            <span style={{ color: "var(--hg-ink-muted)" }}>
              {copy.cart.deliveryFee}
            </span>
            <span className="tabular-nums">
              {order.deliveryFeePaisa === 0
                ? copy.cart.freeShippingApplied
                : formatBdtFromPaisa(
                    order.deliveryFeePaisa,
                    ctx.effectiveLocale,
                  )}
            </span>
          </div>
          <div
            className="flex justify-between border-t pt-2 text-base font-bold"
            style={{ borderColor: "var(--hg-border)" }}
          >
            <span>{copy.cart.total}</span>
            <span data-testid="receipt-total-paisa" className="tabular-nums">
              {formatBdtFromPaisa(order.totalPaisa, ctx.effectiveLocale)}
            </span>
          </div>
        </div>
      </section>

      <Link
        href="/"
        className="inline-block px-5 py-2.5 text-sm font-semibold"
        style={{
          backgroundColor: "var(--hg-accent)",
          color: "var(--hg-accent-fg)",
          borderRadius: "var(--hg-button-radius)",
        }}
      >
        {copy.receipt.continueShopping}
      </Link>
    </div>
  );
}

export default function StorefrontOrderReceiptPage({
  params,
  searchParams,
}: {
  params: Promise<{
    tenantId: string;
    localePref: string;
    orderNumber: string;
  }>;
  searchParams: Promise<{ token?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto h-72 max-w-2xl animate-pulse rounded-lg bg-black/5" />
      }
    >
      <OrderReceiptContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
