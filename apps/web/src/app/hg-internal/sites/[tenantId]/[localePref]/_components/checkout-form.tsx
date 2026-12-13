"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  DELIVERY_ZONES,
  formatBdtFromPaisa,
  pickLocalizedText,
  STOREFRONT_COPY,
  type DeliveryZone,
  type MfsProvider,
  type PaymentMethod,
  type StoreLocale,
} from "@haatghor/shared";
import { useTenantCart } from "@/lib/cart-store";
import type { CachedStorefrontPaymentConfig } from "@/lib/storefront-cache";

interface QuoteSummaryDto {
  canCheckout: boolean;
  rawSubtotalPaisa: number;
  bundleDiscountPaisa: number;
  couponDiscountPaisa: number;
  freeShipping: boolean;
  deliveryFeePaisa: number;
  totalPaisa: number;
  coupon: {
    status: string;
    code: string | null;
    discountPaisa: number;
    minOrderPaisa?: number;
  };
}

export function CheckoutForm({
  tenantId,
  locale,
  headingClass,
  paymentConfigs = [],
  sslcommerzEnabled = false,
}: {
  tenantId: string;
  locale: StoreLocale;
  headingClass: string;
  paymentConfigs?: CachedStorefrontPaymentConfig[];
  sslcommerzEnabled?: boolean;
}) {
  const copy = STOREFRONT_COPY[locale];
  const { items, clearCart } = useTenantCart(tenantId);

  const [customerName, setCustomerName] = useState<string>("");
  const [customerPhone, setCustomerPhone] = useState<string>("");
  const [deliveryZone, setDeliveryZone] =
    useState<DeliveryZone>("inside_dhaka");
  const [deliveryAddress, setDeliveryAddress] = useState<string>("");
  const [customerNote, setCustomerNote] = useState<string>("");
  const [couponCode, setCouponCode] = useState<string>("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cod");
  const [mfsProvider, setMfsProvider] = useState<MfsProvider>(
    paymentConfigs[0]?.provider ?? "bkash",
  );
  const [mfsSenderPhone, setMfsSenderPhone] = useState<string>("");
  const [mfsTrxId, setMfsTrxId] = useState<string>("");

  const [quote, setQuote] = useState<QuoteSummaryDto | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const prefsHydratedRef = useRef<boolean>(false);

  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(
        `hg_checkout_prefs:v1:${tenantId}`,
      );
      if (raw) {
        const parsed = JSON.parse(raw) as {
          deliveryZone?: DeliveryZone;
          couponCode?: string | null;
        };
        if (
          parsed.deliveryZone &&
          (DELIVERY_ZONES as readonly string[]).includes(parsed.deliveryZone)
        ) {
          setDeliveryZone(parsed.deliveryZone);
        }
        if (typeof parsed.couponCode === "string") {
          setCouponCode(parsed.couponCode);
        }
      }
    } catch {
      // Ignore storage failures.
    } finally {
      prefsHydratedRef.current = true;
    }
  }, [tenantId]);

  const normalizedCoupon = couponCode.trim().toUpperCase() || null;

  useEffect(() => {
    if (!prefsHydratedRef.current || items.length === 0) {
      return;
    }
    try {
      window.sessionStorage.setItem(
        `hg_checkout_prefs:v1:${tenantId}`,
        JSON.stringify({ deliveryZone, couponCode: normalizedCoupon }),
      );
    } catch {
      // Ignore storage failures.
    }
  }, [tenantId, items.length, deliveryZone, normalizedCoupon]);

  useEffect(() => {
    let cancelled = false;
    async function loadQuote(): Promise<void> {
      if (items.length === 0) {
        setQuote(null);
        return;
      }
      try {
        const res = await fetch("/api/storefront/cart/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            lines: items,
            deliveryZone,
            couponCode: normalizedCoupon,
          }),
        });
        if (!cancelled && res.ok) {
          setQuote((await res.json()) as QuoteSummaryDto);
        }
      } catch {
        // Summary remains best-effort; submit remains authoritative.
      }
    }
    void loadQuote();
    return () => {
      cancelled = true;
    };
  }, [items, deliveryZone, normalizedCoupon]);

  const isZeroTotal = quote !== null && quote.totalPaisa === 0;
  const hasMfsOptions = paymentConfigs.length > 0;
  const canUseManualMfs = hasMfsOptions && !isZeroTotal;
  const canUseSslcommerz = sslcommerzEnabled && !isZeroTotal;
  const selectedMfsConfig =
    paymentConfigs.find((cfg) => cfg.provider === mfsProvider) ??
    paymentConfigs[0] ??
    null;

  useEffect(() => {
    if (
      isZeroTotal &&
      (paymentMethod === "manual_mfs" || paymentMethod === "byog_sslcommerz")
    ) {
      setPaymentMethod("cod");
    }
  }, [isZeroTotal, paymentMethod]);

  const payloadSignature = useMemo(
    () =>
      JSON.stringify({
        items,
        deliveryZone,
        couponCode: normalizedCoupon,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        deliveryAddress: deliveryAddress.trim(),
        customerNote: customerNote.trim(),
        paymentMethod,
        ...(paymentMethod === "manual_mfs"
          ? {
              mfsProvider: selectedMfsConfig?.provider ?? mfsProvider,
              mfsSenderPhone: mfsSenderPhone.trim(),
              mfsTrxId: mfsTrxId.trim().toUpperCase(),
            }
          : {}),
      }),
    [
      items,
      deliveryZone,
      normalizedCoupon,
      customerName,
      customerPhone,
      deliveryAddress,
      customerNote,
      paymentMethod,
      selectedMfsConfig,
      mfsProvider,
      mfsSenderPhone,
      mfsTrxId,
    ],
  );

  const idempotencyRef = useRef<{ signature: string; key: string } | null>(
    null,
  );

  function getOrMintIdempotencyKey(): string {
    if (
      !idempotencyRef.current ||
      idempotencyRef.current.signature !== payloadSignature
    ) {
      idempotencyRef.current = {
        signature: payloadSignature,
        key: crypto.randomUUID(),
      };
    }
    return idempotencyRef.current.key;
  }

  async function handleSubmit(
    event: React.SyntheticEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (submitting || items.length === 0) {
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);

    try {
      const idempotencyKey = getOrMintIdempotencyKey();
      const useMfs = paymentMethod === "manual_mfs" && canUseManualMfs;
      const useByog = paymentMethod === "byog_sslcommerz" && canUseSslcommerz;
      const endpoint = useByog
        ? "/api/storefront/checkout/byog"
        : useMfs
          ? "/api/storefront/checkout/mfs"
          : "/api/storefront/checkout/cod";
      const payload = useMfs
        ? {
            lines: items,
            deliveryZone,
            couponCode: normalizedCoupon,
            idempotencyKey,
            customerName,
            customerPhone,
            deliveryAddress,
            customerNote,
            mfsProvider: selectedMfsConfig?.provider ?? mfsProvider,
            mfsSenderPhone,
            mfsTrxId,
          }
        : {
            lines: items,
            deliveryZone,
            couponCode: normalizedCoupon,
            idempotencyKey,
            customerName,
            customerPhone,
            deliveryAddress,
            customerNote,
          };

      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = (await response.json()) as {
        error?: string;
        code?: string;
        minOrderPaisa?: number;
        order?: { orderNumber: string };
        receiptToken?: string;
        redirectUrl?: string;
      };

      if (!response.ok) {
        if (data.code === "INSUFFICIENT_STOCK") {
          setErrorMsg(copy.errors.insufficientStock);
        } else if (data.code === "PRODUCT_UNAVAILABLE") {
          setErrorMsg(copy.errors.productUnavailable);
        } else if (data.code === "INVALID_OR_UNAVAILABLE") {
          setErrorMsg(copy.errors.invalidCoupon);
        } else if (
          data.code === "MIN_ORDER_NOT_MET" &&
          data.minOrderPaisa !== undefined
        ) {
          setErrorMsg(
            `${copy.errors.minOrderNotMetPrefix} ${formatBdtFromPaisa(data.minOrderPaisa, locale)}`,
          );
        } else if (data.code === "DELIVERY_ZONE_UNAVAILABLE") {
          setErrorMsg(copy.errors.deliveryZoneUnavailable);
        } else if (data.code === "IDEMPOTENCY_CONFLICT") {
          setErrorMsg(copy.errors.idempotencyConflict);
        } else if (data.code === "DUPLICATE_MFS_TRX_ID") {
          setErrorMsg(copy.errors.duplicateMfsTrxId);
        } else if (data.code === "PENDING_MFS_LIMIT") {
          setErrorMsg(copy.errors.pendingMfsLimit);
        } else if (data.code === "PENDING_BYOG_LIMIT") {
          setErrorMsg(copy.errors.pendingByogLimit);
        } else if (
          data.code === "PAYMENT_METHOD_UNAVAILABLE" ||
          data.code === "PAYMENT_GATEWAY_CONFIG_MISSING"
        ) {
          setErrorMsg(copy.errors.paymentMethodUnavailable);
        } else if (data.code === "ZERO_TOTAL_MFS_FORBIDDEN") {
          setErrorMsg(copy.errors.zeroTotalMfsForbidden);
        } else if (data.code === "ZERO_TOTAL_BYOG_FORBIDDEN") {
          setErrorMsg(copy.errors.zeroTotalByogForbidden);
        } else if (data.code === "PAYMENT_INIT_IN_PROGRESS") {
          setErrorMsg(copy.errors.paymentInitInProgress);
        } else {
          setErrorMsg(data.error ?? copy.errors.genericCheckoutError);
        }
        return;
      }

      if (useByog && data.redirectUrl) {
        idempotencyRef.current = null;
        prefsHydratedRef.current = false;
        clearCart();
        try {
          window.sessionStorage.removeItem(`hg_checkout_prefs:v1:${tenantId}`);
        } catch {
          // Ignore storage cleanup failures.
        }
        window.location.assign(data.redirectUrl);
        return;
      }

      if (data.order?.orderNumber && data.receiptToken) {
        idempotencyRef.current = null;
        prefsHydratedRef.current = false;
        clearCart();
        try {
          window.sessionStorage.removeItem(`hg_checkout_prefs:v1:${tenantId}`);
        } catch {
          // Ignore storage cleanup failures.
        }
        const receiptUrl = new URL(
          `/orders/${encodeURIComponent(data.order.orderNumber)}?token=${encodeURIComponent(data.receiptToken)}`,
          window.location.origin,
        );
        window.location.assign(receiptUrl.href);
      }
    } catch {
      setErrorMsg(copy.errors.genericCheckoutError);
    } finally {
      setSubmitting(false);
    }
  }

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
        {copy.checkout.title}
      </h1>

      <form
        onSubmit={(event) => {
          void handleSubmit(event);
        }}
        className="grid gap-6 lg:grid-cols-3 lg:items-start"
      >
        <div
          className="space-y-4 border p-5 lg:col-span-2"
          style={{
            backgroundColor: "var(--hg-surface)",
            borderColor: "var(--hg-border)",
            borderRadius: "var(--hg-card-radius)",
          }}
        >
          <div className="space-y-1">
            <label
              htmlFor="checkout-name"
              className="block text-sm font-semibold"
              style={{ color: "var(--hg-ink)" }}
            >
              {copy.checkout.customerName}
            </label>
            <input
              id="checkout-name"
              data-testid="checkout-name"
              type="text"
              autoComplete="name"
              required
              minLength={2}
              maxLength={80}
              value={customerName}
              onChange={(event) => {
                setCustomerName(event.target.value);
              }}
              className="w-full border px-3 py-2.5 text-sm"
              style={{
                borderColor: "var(--hg-border)",
                borderRadius: "var(--hg-radius)",
              }}
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="checkout-phone"
              className="block text-sm font-semibold"
              style={{ color: "var(--hg-ink)" }}
            >
              {copy.checkout.customerPhone}
            </label>
            <input
              id="checkout-phone"
              data-testid="checkout-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              required
              value={customerPhone}
              onChange={(event) => {
                setCustomerPhone(event.target.value);
              }}
              placeholder="01711123456"
              className="w-full border px-3 py-2.5 text-sm"
              style={{
                borderColor: "var(--hg-border)",
                borderRadius: "var(--hg-radius)",
              }}
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="checkout-zone"
              className="block text-sm font-semibold"
              style={{ color: "var(--hg-ink)" }}
            >
              {copy.checkout.deliveryZone}
            </label>
            <select
              id="checkout-zone"
              data-testid="checkout-zone"
              value={deliveryZone}
              onChange={(event) => {
                setDeliveryZone(event.target.value as DeliveryZone);
              }}
              className="w-full border px-3 py-2.5 text-sm"
              style={{
                borderColor: "var(--hg-border)",
                borderRadius: "var(--hg-radius)",
                backgroundColor: "var(--hg-surface)",
              }}
            >
              {DELIVERY_ZONES.map((zone) => (
                <option key={zone} value={zone}>
                  {copy.deliveryZones[zone]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="checkout-address"
              className="block text-sm font-semibold"
              style={{ color: "var(--hg-ink)" }}
            >
              {copy.checkout.deliveryAddress}
            </label>
            <textarea
              id="checkout-address"
              data-testid="checkout-address"
              autoComplete="street-address"
              required
              minLength={5}
              maxLength={300}
              rows={3}
              value={deliveryAddress}
              onChange={(event) => {
                setDeliveryAddress(event.target.value);
              }}
              className="w-full border px-3 py-2.5 text-sm"
              style={{
                borderColor: "var(--hg-border)",
                borderRadius: "var(--hg-radius)",
              }}
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="checkout-note"
              className="block text-sm font-semibold"
              style={{ color: "var(--hg-ink)" }}
            >
              {copy.checkout.customerNote}
            </label>
            <input
              id="checkout-note"
              type="text"
              maxLength={300}
              value={customerNote}
              onChange={(event) => {
                setCustomerNote(event.target.value);
              }}
              className="w-full border px-3 py-2.5 text-sm"
              style={{
                borderColor: "var(--hg-border)",
                borderRadius: "var(--hg-radius)",
              }}
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="checkout-coupon"
              className="block text-sm font-semibold"
              style={{ color: "var(--hg-ink)" }}
            >
              {copy.cart.couponLabel}
            </label>
            <input
              id="checkout-coupon"
              type="text"
              maxLength={32}
              value={couponCode}
              onChange={(event) => {
                setCouponCode(event.target.value);
              }}
              className="w-full border px-3 py-2 text-sm uppercase"
              style={{
                borderColor: "var(--hg-border)",
                borderRadius: "var(--hg-radius)",
              }}
            />
          </div>
        </div>

        <aside
          className="space-y-4 border p-5 shadow-xs lg:sticky lg:top-24 lg:self-start"
          style={{
            backgroundColor: "var(--hg-surface-muted)",
            borderColor: "var(--hg-border)",
            borderRadius: "var(--hg-card-radius)",
          }}
        >
          <h2 className="text-base font-semibold" style={{ color: "var(--hg-ink)" }}>
            {copy.checkout.orderSummary}
          </h2>

          <div
            className="space-y-3 border p-3 text-xs font-medium"
            style={{
              backgroundColor: "var(--hg-surface)",
              borderColor: "var(--hg-border)",
              borderRadius: "var(--hg-radius)",
            }}
          >
            <p className="font-semibold" style={{ color: "var(--hg-ink)" }}>
              {copy.checkout.paymentMethodLabel}
            </p>

            <label className="flex cursor-pointer items-start gap-2">
              <input
                type="radio"
                name="paymentMethod"
                value="cod"
                data-testid="checkout-payment-cod"
                checked={paymentMethod === "cod"}
                onChange={() => {
                  setPaymentMethod("cod");
                }}
              />
              <span style={{ color: "var(--hg-ink)" }}>
                {copy.checkout.paymentMethodCod}
              </span>
            </label>

            {sslcommerzEnabled ? (
              <div className="space-y-1.5">
                <label
                  className={`flex items-start gap-2 ${
                    canUseSslcommerz ? "cursor-pointer" : "cursor-not-allowed opacity-60"
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="byog_sslcommerz"
                    data-testid="checkout-payment-sslcommerz"
                    disabled={!canUseSslcommerz}
                    checked={paymentMethod === "byog_sslcommerz"}
                    onChange={() => {
                      if (canUseSslcommerz) {
                        setPaymentMethod("byog_sslcommerz");
                      }
                    }}
                  />
                  <span style={{ color: "var(--hg-ink)" }}>
                    {copy.checkout.paymentMethodSslcommerz}
                  </span>
                </label>
                {isZeroTotal ? (
                  <p
                    data-testid="checkout-sslcommerz-zero-disabled"
                    className="text-[11px] font-medium"
                    style={{ color: "var(--hg-ink-muted)" }}
                  >
                    {copy.checkout.sslcommerzZeroTotalDisabled}
                  </p>
                ) : null}
              </div>
            ) : null}

            {hasMfsOptions ? (
              <div className="space-y-2">
                <label
                  className={`flex items-start gap-2 ${
                    canUseManualMfs ? "cursor-pointer" : "cursor-not-allowed opacity-60"
                  }`}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="manual_mfs"
                    data-testid="checkout-payment-mfs"
                    disabled={!canUseManualMfs}
                    checked={paymentMethod === "manual_mfs"}
                    onChange={() => {
                      if (canUseManualMfs) {
                        setPaymentMethod("manual_mfs");
                      }
                    }}
                  />
                  <span style={{ color: "var(--hg-ink)" }}>
                    {copy.checkout.paymentMethodMfs}
                  </span>
                </label>

                {isZeroTotal ? (
                  <p
                    data-testid="checkout-mfs-zero-disabled"
                    className="text-[11px] font-medium"
                    style={{ color: "var(--hg-ink-muted)" }}
                  >
                    {copy.checkout.mfsZeroTotalDisabled}
                  </p>
                ) : null}

                {paymentMethod === "manual_mfs" && canUseManualMfs && selectedMfsConfig ? (
                  <div
                    data-testid="checkout-mfs-panel"
                    className="space-y-3 border-t pt-3"
                    style={{ borderColor: "var(--hg-border)" }}
                  >
                    <div className="space-y-1">
                      <label
                        htmlFor="checkout-mfs-provider"
                        className="block text-xs font-semibold"
                        style={{ color: "var(--hg-ink)" }}
                      >
                        {copy.checkout.mfsProviderLabel}
                      </label>
                      <select
                        id="checkout-mfs-provider"
                        data-testid="checkout-mfs-provider"
                        value={selectedMfsConfig.provider}
                        onChange={(event) => {
                          setMfsProvider(event.target.value as MfsProvider);
                        }}
                        className="w-full border px-2.5 py-2 text-xs uppercase"
                        style={{
                          borderColor: "var(--hg-border)",
                          borderRadius: "var(--hg-radius)",
                          backgroundColor: "var(--hg-surface)",
                        }}
                      >
                        {paymentConfigs.map((cfg) => (
                          <option key={cfg.provider} value={cfg.provider}>
                            {cfg.provider.toUpperCase()} ({cfg.accountType})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div
                      data-testid="checkout-mfs-instructions"
                      className="space-y-1 border p-2.5 text-xs"
                      style={{
                        backgroundColor: "var(--hg-surface-muted)",
                        borderColor: "var(--hg-border)",
                        borderRadius: "var(--hg-radius)",
                      }}
                    >
                      <p style={{ color: "var(--hg-ink-muted)" }}>
                        {copy.checkout.mfsReceiverLabel}:{" "}
                        <strong
                          data-testid="checkout-mfs-receiver-number"
                          className="font-mono"
                          style={{ color: "var(--hg-ink)" }}
                        >
                          {selectedMfsConfig.accountNumber}
                        </strong>{" "}
                        ({selectedMfsConfig.accountType})
                      </p>
                      <p style={{ color: "var(--hg-ink)" }}>
                        {pickLocalizedText(
                          locale,
                          selectedMfsConfig.instructionsEn,
                          selectedMfsConfig.instructionsBn,
                        )}
                      </p>
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="checkout-mfs-sender-phone"
                        className="block text-xs font-semibold"
                        style={{ color: "var(--hg-ink)" }}
                      >
                        {copy.checkout.mfsSenderPhoneLabel}
                      </label>
                      <input
                        id="checkout-mfs-sender-phone"
                        data-testid="checkout-mfs-sender-phone"
                        type="tel"
                        inputMode="tel"
                        required
                        placeholder="01711123456"
                        value={mfsSenderPhone}
                        onChange={(event) => {
                          setMfsSenderPhone(event.target.value);
                        }}
                        className="w-full border px-2.5 py-2 text-xs"
                        style={{
                          borderColor: "var(--hg-border)",
                          borderRadius: "var(--hg-radius)",
                        }}
                      />
                      <p className="text-[11px]" style={{ color: "var(--hg-ink-muted)" }}>
                        {copy.checkout.mfsSenderPhoneHint}
                      </p>
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="checkout-mfs-trx-id"
                        className="block text-xs font-semibold"
                        style={{ color: "var(--hg-ink)" }}
                      >
                        {copy.checkout.mfsTrxIdLabel}
                      </label>
                      <input
                        id="checkout-mfs-trx-id"
                        data-testid="checkout-mfs-trx-id"
                        type="text"
                        required
                        minLength={6}
                        maxLength={32}
                        placeholder={copy.checkout.mfsTrxIdPlaceholder}
                        value={mfsTrxId}
                        onChange={(event) => {
                          setMfsTrxId(event.target.value);
                        }}
                        className="w-full border px-2.5 py-2 font-mono text-xs uppercase"
                        style={{
                          borderColor: "var(--hg-border)",
                          borderRadius: "var(--hg-radius)",
                        }}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {quote ? (
            <div className="space-y-2 text-sm">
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
              <div
                className="flex justify-between border-t pt-2 text-base font-bold"
                style={{ borderColor: "var(--hg-border)" }}
              >
                <span>{copy.cart.total}</span>
                <span data-testid="checkout-total-paisa" className="tabular-nums">
                  {formatBdtFromPaisa(quote.totalPaisa, locale)}
                </span>
              </div>
            </div>
          ) : null}

          {errorMsg ? (
            <p
              role="alert"
              data-testid="checkout-error"
              className="text-xs font-semibold text-red-700"
            >
              {errorMsg}
            </p>
          ) : null}

          <button
            type="submit"
            data-testid="checkout-submit"
            disabled={submitting || (quote !== null && !quote.canCheckout)}
            className="w-full px-5 py-3 text-sm font-semibold transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            style={{
              backgroundColor: "var(--hg-accent)",
              color: "var(--hg-accent-fg)",
              borderRadius: "var(--hg-button-radius)",
            }}
          >
            {submitting
              ? paymentMethod === "byog_sslcommerz" && canUseSslcommerz
                ? copy.checkout.redirectingToGateway
                : copy.checkout.placingOrder
              : paymentMethod === "byog_sslcommerz" && canUseSslcommerz
                ? copy.checkout.placeByogOrder
                : paymentMethod === "manual_mfs" && canUseManualMfs
                  ? copy.checkout.placeMfsOrder
                  : copy.checkout.placeOrder}
          </button>
        </aside>
      </form>
    </div>
  );
}
