"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  DELIVERY_ZONES,
  formatBdtFromPaisa,
  pickLocalizedText,
  STOREFRONT_COPY,
  type DeliveryZone,
  type StoreLocale,
  type WaterfallCouponResult,
} from "@haatghor/shared";
import { useTenantCart } from "@/lib/cart-store";

interface QuotedLineDto {
  variantId: string;
  productId: string | null;
  productSlug: string | null;
  productTitleEn: string | null;
  productTitleBn: string | null;
  variantTitle: string | null;
  sku: string | null;
  unitPricePaisa: number;
  requestedQty: number;
  availableStockQty: number;
  effectiveQty: number;
  status: "available" | "insufficient_stock" | "unavailable";
  rawSubtotalPaisa: number;
  bundleDiscountPaisa: number;
  lineTotalPaisa: number;
}

interface CartQuoteResponseDto {
  lines: QuotedLineDto[];
  canCheckout: boolean;
  deliveryZone: DeliveryZone;
  rawSubtotalPaisa: number;
  bundleDiscountPaisa: number;
  netMerchandisePaisa: number;
  couponDiscountPaisa: number;
  discountedMerchandisePaisa: number;
  freeShipping: boolean;
  deliveryFeePaisa: number;
  amountToFreeShippingPaisa: number | null;
  totalPaisa: number;
  coupon: WaterfallCouponResult;
}

const CHECKOUT_PREFS_KEY = (tenantId: string) =>
  `hg_checkout_prefs:v1:${tenantId}`;

function saveCheckoutPrefs(
  tenantId: string,
  deliveryZone: DeliveryZone,
  couponCode: string | null,
): void {
  try {
    window.sessionStorage.setItem(
      CHECKOUT_PREFS_KEY(tenantId),
      JSON.stringify({ deliveryZone, couponCode }),
    );
  } catch {
    // Ignore storage errors in restricted browsing modes.
  }
}

export function CartView({
  tenantId,
  locale,
  headingClass,
}: {
  tenantId: string;
  locale: StoreLocale;
  headingClass: string;
}) {
  const copy = STOREFRONT_COPY[locale];
  const { items, setItemQty, removeItem } = useTenantCart(tenantId);

  const [deliveryZone, setDeliveryZone] =
    useState<DeliveryZone>("inside_dhaka");
  const [couponInput, setCouponInput] = useState<string>("");
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(null);
  const [quote, setQuote] = useState<CartQuoteResponseDto | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  useEffect(() => {
    saveCheckoutPrefs(tenantId, deliveryZone, appliedCoupon);
  }, [tenantId, deliveryZone, appliedCoupon]);

  useEffect(() => {
    let cancelled = false;

    async function fetchQuote(): Promise<void> {
      if (items.length === 0) {
        setQuote(null);
        setQuoteError(null);
        setLoading(false);
        return;
      }

      setLoading(true);
      try {
        const res = await fetch("/api/storefront/cart/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            lines: items,
            deliveryZone,
            couponCode: appliedCoupon,
          }),
        });
        const data: unknown = await res.json();
        if (cancelled) {
          return;
        }
        if (!res.ok) {
          const errObj = data as { error?: string; code?: string };
          setQuoteError(
            errObj.code === "DELIVERY_ZONE_UNAVAILABLE"
              ? copy.errors.deliveryZoneUnavailable
              : (errObj.error ?? copy.errors.genericCheckoutError),
          );
          setQuote(null);
        } else {
          setQuote(data as CartQuoteResponseDto);
          setQuoteError(null);
        }
      } catch {
        if (!cancelled) {
          setQuoteError(copy.errors.genericCheckoutError);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void fetchQuote();
    return () => {
      cancelled = true;
    };
  }, [
    items,
    deliveryZone,
    appliedCoupon,
    copy.errors.deliveryZoneUnavailable,
    copy.errors.genericCheckoutError,
  ]);

  if (items.length === 0) {
    return (
      <div
        className="space-y-4 border p-8 text-center"
        style={{
          backgroundColor: "var(--hg-surface-muted)",
          borderColor: "var(--hg-border)",
          borderRadius: "var(--hg-card-radius)",
        }}
      >
        <h1 className={`text-2xl ${headingClass}`} style={{ color: "var(--hg-ink)" }}>
          {copy.cart.emptyTitle}
        </h1>
        <p className="text-sm" style={{ color: "var(--hg-ink-muted)" }}>
          {copy.cart.emptyBody}
        </p>
        <Link
          href="/catalog"
          className="inline-block px-5 py-2.5 text-sm font-semibold"
          style={{
            backgroundColor: "var(--hg-accent)",
            color: "var(--hg-accent-fg)",
            borderRadius: "var(--hg-button-radius)",
          }}
        >
          {copy.cart.continueShopping}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <h1
        className={`text-2xl sm:text-3xl ${headingClass}`}
        style={{ color: "var(--hg-ink)", fontFamily: "var(--hg-font-display)" }}
      >
        {copy.cart.title}
      </h1>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Line Items */}
        <div className="space-y-3 lg:col-span-2">
          {loading && !quote ? (
            <div
              className="h-44 animate-pulse border"
              style={{
                backgroundColor: "var(--hg-surface-muted)",
                borderColor: "var(--hg-border)",
                borderRadius: "var(--hg-card-radius)",
              }}
            />
          ) : (
            (quote?.lines ?? []).map((line) => {
              const title = line.productTitleEn
                ? pickLocalizedText(locale, line.productTitleEn, line.productTitleBn)
                : line.variantId;
              return (
                <div
                  key={line.variantId}
                  data-testid={`cart-line-${line.variantId}`}
                  className="flex flex-col justify-between gap-3 border p-4 sm:flex-row sm:items-center"
                  style={{
                    backgroundColor: "var(--hg-surface)",
                    borderColor: "var(--hg-border)",
                    borderRadius: "var(--hg-card-radius)",
                  }}
                >
                  <div className="space-y-1">
                    {line.productSlug ? (
                      <Link
                        href={`/products/${line.productSlug}`}
                        className="font-semibold hover:underline"
                        style={{ color: "var(--hg-ink)" }}
                      >
                        {title}
                      </Link>
                    ) : (
                      <p className="font-semibold" style={{ color: "var(--hg-ink)" }}>
                        {title}
                      </p>
                    )}
                    {line.variantTitle ? (
                      <p className="text-xs" style={{ color: "var(--hg-ink-muted)" }}>
                        {line.variantTitle}
                      </p>
                    ) : null}
                    <p
                      className="text-sm font-medium tabular-nums"
                      style={{ color: "var(--hg-ink)" }}
                    >
                      {formatBdtFromPaisa(line.unitPricePaisa, locale)}
                    </p>

                    {line.status === "unavailable" ? (
                      <p className="text-xs font-semibold text-red-700">
                        {copy.cart.unavailableLine}
                      </p>
                    ) : line.status === "insufficient_stock" ? (
                      <div className="flex items-center gap-2 text-xs font-semibold text-amber-800">
                        <span>
                          {copy.cart.insufficientStockLine} (
                          {line.availableStockQty})
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setItemQty(line.variantId, line.availableStockQty);
                          }}
                          className="underline"
                        >
                          {line.availableStockQty}
                        </button>
                      </div>
                    ) : null}
                  </div>

                  <div className="flex items-center justify-between gap-4 sm:justify-end">
                    <div
                      className="inline-flex items-center border"
                      style={{
                        borderColor: "var(--hg-border)",
                        borderRadius: "var(--hg-button-radius)",
                      }}
                    >
                      <button
                        type="button"
                        aria-label="Decrease quantity"
                        onClick={() => {
                          setItemQty(line.variantId, line.requestedQty - 1);
                        }}
                        className="px-2.5 py-1 text-sm font-bold"
                      >
                        -
                      </button>
                      <span className="min-w-[2rem] text-center text-sm font-semibold tabular-nums">
                        {line.requestedQty}
                      </span>
                      <button
                        type="button"
                        aria-label="Increase quantity"
                        onClick={() => {
                          setItemQty(line.variantId, line.requestedQty + 1);
                        }}
                        disabled={
                          line.status === "unavailable" ||
                          line.requestedQty >= line.availableStockQty
                        }
                        className="px-2.5 py-1 text-sm font-bold disabled:opacity-40"
                      >
                        +
                      </button>
                    </div>

                    <div className="text-right">
                      <p
                        className="text-sm font-bold tabular-nums"
                        style={{ color: "var(--hg-ink)" }}
                      >
                        {formatBdtFromPaisa(line.lineTotalPaisa, locale)}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          removeItem(line.variantId);
                        }}
                        className="text-xs underline"
                        style={{ color: "var(--hg-ink-muted)" }}
                      >
                        {copy.cart.remove}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Summary & Estimator */}
        <aside
          className="space-y-4 border p-5 shadow-xs lg:sticky lg:top-24 lg:self-start"
          style={{
            backgroundColor: "var(--hg-surface-muted)",
            borderColor: "var(--hg-border)",
            borderRadius: "var(--hg-card-radius)",
          }}
        >
          {/* Delivery Zone */}
          <div className="space-y-1.5">
            <label
              htmlFor="cart-delivery-zone"
              className="block text-xs font-semibold uppercase"
              style={{ color: "var(--hg-ink)" }}
            >
              {copy.cart.deliveryZoneLabel}
            </label>
            <select
              id="cart-delivery-zone"
              data-testid="cart-delivery-zone"
              value={deliveryZone}
              onChange={(event) => {
                setDeliveryZone(event.target.value as DeliveryZone);
              }}
              className="w-full border px-3 py-2 text-sm"
              style={{
                backgroundColor: "var(--hg-surface)",
                borderColor: "var(--hg-border)",
                borderRadius: "var(--hg-radius)",
                color: "var(--hg-ink)",
              }}
            >
              {DELIVERY_ZONES.map((zone) => (
                <option key={zone} value={zone}>
                  {copy.deliveryZones[zone]}
                </option>
              ))}
            </select>
          </div>

          {/* Coupon Form */}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const normalized = couponInput.trim().toUpperCase();
              setAppliedCoupon(normalized || null);
            }}
            className="space-y-1.5"
          >
            <label
              htmlFor="cart-coupon-input"
              className="block text-xs font-semibold uppercase"
              style={{ color: "var(--hg-ink)" }}
            >
              {copy.cart.couponLabel}
            </label>
            <div className="flex gap-2">
              <input
                id="cart-coupon-input"
                data-testid="cart-coupon-input"
                type="text"
                value={couponInput}
                onChange={(event) => {
                  setCouponInput(event.target.value);
                }}
                placeholder={copy.cart.couponPlaceholder}
                className="min-w-0 flex-1 border px-3 py-2 text-sm uppercase"
                style={{
                  backgroundColor: "var(--hg-surface)",
                  borderColor: "var(--hg-border)",
                  borderRadius: "var(--hg-radius)",
                  color: "var(--hg-ink)",
                }}
              />
              <button
                type="submit"
                data-testid="cart-coupon-apply"
                className="px-3 py-2 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--hg-accent)",
                  color: "var(--hg-accent-fg)",
                  borderRadius: "var(--hg-button-radius)",
                }}
              >
                {copy.cart.applyCoupon}
              </button>
            </div>

            {appliedCoupon && quote?.coupon.status === "INVALID_OR_UNAVAILABLE" ? (
              <p data-testid="cart-coupon-error" className="text-xs font-medium text-red-700">
                {copy.errors.invalidCoupon}
              </p>
            ) : null}
            {appliedCoupon && quote?.coupon.status === "MIN_ORDER_NOT_MET" ? (
              <p data-testid="cart-coupon-error" className="text-xs font-medium text-amber-800">
                {copy.errors.minOrderNotMetPrefix}{" "}
                {formatBdtFromPaisa(quote.coupon.minOrderPaisa, locale)}
              </p>
            ) : null}
            {appliedCoupon && quote?.coupon.status === "applied" ? (
              <div className="flex items-center justify-between text-xs font-semibold text-emerald-800">
                <span>
                  {quote.coupon.code}: -
                  {formatBdtFromPaisa(quote.coupon.discountPaisa, locale)}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setAppliedCoupon(null);
                    setCouponInput("");
                  }}
                  className="underline"
                >
                  {copy.cart.removeCoupon}
                </button>
              </div>
            ) : null}
          </form>

          {quoteError ? (
            <p className="text-xs font-medium text-red-700">{quoteError}</p>
          ) : null}

          {quote ? (
            <div
              className="space-y-2 border-t pt-3 text-sm"
              style={{ borderColor: "var(--hg-border)" }}
            >
              <div className="flex justify-between">
                <span style={{ color: "var(--hg-ink-muted)" }}>
                  {copy.cart.subtotal}
                </span>
                <span className="tabular-nums">
                  {formatBdtFromPaisa(quote.rawSubtotalPaisa, locale)}
                </span>
              </div>

              {quote.bundleDiscountPaisa > 0 ? (
                <div className="flex justify-between text-emerald-800">
                  <span>{copy.cart.bundleDiscount}</span>
                  <span className="tabular-nums">
                    -{formatBdtFromPaisa(quote.bundleDiscountPaisa, locale)}
                  </span>
                </div>
              ) : null}

              {quote.couponDiscountPaisa > 0 ? (
                <div className="flex justify-between text-emerald-800">
                  <span>{copy.cart.couponDiscount}</span>
                  <span className="tabular-nums">
                    -{formatBdtFromPaisa(quote.couponDiscountPaisa, locale)}
                  </span>
                </div>
              ) : null}

              <div className="flex justify-between">
                <span style={{ color: "var(--hg-ink-muted)" }}>
                  {copy.cart.deliveryFee}
                </span>
                <span className="tabular-nums">
                  {quote.freeShipping
                    ? copy.cart.freeShippingApplied
                    : formatBdtFromPaisa(quote.deliveryFeePaisa, locale)}
                </span>
              </div>

              {quote.amountToFreeShippingPaisa !== null &&
              quote.amountToFreeShippingPaisa > 0 ? (
                <div className="space-y-1.5 pt-1">
                  <p className="text-xs" style={{ color: "var(--hg-ink-muted)" }}>
                    {copy.cart.freeShippingPromptPrefix}{" "}
                    {formatBdtFromPaisa(quote.amountToFreeShippingPaisa, locale)}{" "}
                    {copy.cart.freeShippingPromptSuffix}
                  </p>
                  <div
                    className="h-1.5 w-full overflow-hidden rounded-full"
                    style={{ backgroundColor: "var(--hg-border)" }}
                  >
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        backgroundColor: "var(--hg-accent)",
                        width: `${String(
                          Math.min(
                            92,
                            Math.max(
                              12,
                              Math.round(
                                (quote.discountedMerchandisePaisa /
                                  (quote.discountedMerchandisePaisa +
                                    quote.amountToFreeShippingPaisa)) *
                                  100,
                              ),
                            ),
                          ),
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              ) : null}

              <div
                className="flex justify-between border-t pt-2 text-base font-bold"
                style={{ borderColor: "var(--hg-border)" }}
              >
                <span>{copy.cart.total}</span>
                <span data-testid="cart-total-paisa" className="tabular-nums">
                  {formatBdtFromPaisa(quote.totalPaisa, locale)}
                </span>
              </div>
            </div>
          ) : null}

          {quote && !quote.canCheckout ? (
            <p className="text-xs font-medium text-amber-800">
              {copy.cart.fixCartNotice}
            </p>
          ) : null}

          {quote?.canCheckout ? (
            <Link
              href="/checkout"
              data-testid="cart-proceed-checkout"
              className="block w-full px-4 py-3 text-center text-sm font-semibold transition-opacity hover:opacity-90"
              style={{
                backgroundColor: "var(--hg-accent)",
                color: "var(--hg-accent-fg)",
                borderRadius: "var(--hg-button-radius)",
              }}
            >
              {copy.cart.proceedToCheckout}
            </Link>
          ) : (
            <button
              type="button"
              disabled
              className="block w-full cursor-not-allowed px-4 py-3 text-center text-sm font-semibold opacity-50"
              style={{
                backgroundColor: "var(--hg-accent)",
                color: "var(--hg-accent-fg)",
                borderRadius: "var(--hg-button-radius)",
              }}
            >
              {copy.cart.proceedToCheckout}
            </button>
          )}
        </aside>
      </div>
    </div>
  );
}
