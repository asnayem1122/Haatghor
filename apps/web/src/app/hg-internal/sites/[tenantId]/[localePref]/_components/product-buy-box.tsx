"use client";

import Image from "next/image";
import Link from "next/link";
import { useMemo, useState } from "react";
import {
  calculateVolumeBundleDiscountPaisa,
  formatBdtFromPaisa,
  pickLocalizedText,
  STOREFRONT_COPY,
  type StoreLocale,
} from "@haatghor/shared";
import type { CachedStorefrontProductDetail } from "@/lib/storefront-cache";
import { useTenantCart } from "@/lib/cart-store";
import { useLiveProductStock } from "@/lib/live-stock-store";

export function ProductBuyBox({
  tenantId,
  detail,
  locale,
  headingClass,
}: {
  tenantId: string;
  detail: CachedStorefrontProductDetail;
  locale: StoreLocale;
  headingClass: string;
}) {
  const copy = STOREFRONT_COPY[locale];
  const { addItem } = useTenantCart(tenantId);
  const liveStockMap = useLiveProductStock(detail.product.id);

  const [selectedVariantId, setSelectedVariantId] = useState<string>(
    detail.variants[0]?.id ?? "",
  );
  const [selectedMediaId, setSelectedMediaId] = useState<string | null>(null);
  const [qty, setQty] = useState<number>(1);
  const [addedNotice, setAddedNotice] = useState<boolean>(false);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);

  const selectedVariant = useMemo(
    () =>
      detail.variants.find((v) => v.id === selectedVariantId) ??
      detail.variants[0] ??
      null,
    [detail.variants, selectedVariantId],
  );

  const orderedMedia = useMemo(() => {
    const validMedia = detail.media.filter((m) => m.publicUrl !== null);
    if (!selectedVariant) {
      return validMedia;
    }
    const variantSpecific = validMedia.filter(
      (m) => m.variantId === selectedVariant.id,
    );
    const general = validMedia.filter((m) => m.variantId !== selectedVariant.id);
    return [...variantSpecific, ...general];
  }, [detail.media, selectedVariant]);

  const activeMedia = useMemo(() => {
    if (selectedMediaId) {
      const explicit = orderedMedia.find((m) => m.id === selectedMediaId);
      if (explicit) {
        return explicit;
      }
    }
    return orderedMedia[0] ?? null;
  }, [orderedMedia, selectedMediaId]);

  const liveStockQty =
    selectedVariant && liveStockMap !== null
      ? (liveStockMap[selectedVariant.id] ?? 0)
      : null;

  const maxAllowedQty =
    liveStockQty !== null ? Math.min(99, Math.max(0, liveStockQty)) : 99;
  const effectiveQty =
    maxAllowedQty > 0 ? Math.min(qty, maxAllowedQty) : 1;

  const unitPricePaisa = selectedVariant?.pricePaisa ?? 0;
  const bundleDiscountPaisa = selectedVariant
    ? calculateVolumeBundleDiscountPaisa(
        unitPricePaisa,
        effectiveQty,
        detail.volumeBundles,
      )
    : 0;
  const lineTotalPaisa = unitPricePaisa * effectiveQty - bundleDiscountPaisa;

  const productTitle = pickLocalizedText(
    locale,
    detail.product.titleEn,
    detail.product.titleBn,
  );
  const productDescription = pickLocalizedText(
    locale,
    detail.product.descriptionEn,
    detail.product.descriptionBn,
  );
  const categoryName = pickLocalizedText(
    locale,
    detail.product.categoryNameEn,
    detail.product.categoryNameBn,
  );

  function handleSelectVariant(variantId: string): void {
    setSelectedVariantId(variantId);
    setSelectedMediaId(null);
    setAddedNotice(false);
    if (liveStockMap !== null) {
      const nextMax = Math.min(99, Math.max(1, liveStockMap[variantId] ?? 0));
      setQty((prev) => Math.min(prev, nextMax));
    }
  }

  function handleAddToCart(): void {
    if (!selectedVariant || liveStockQty === null || liveStockQty <= 0) {
      return;
    }
    addItem(selectedVariant.id, effectiveQty, liveStockQty);
    setAddedNotice(true);
  }

  const swatchColor =
    selectedVariant?.optionsJson.color_hex ?? "var(--hg-accent)";
  const monogram = productTitle.trim().charAt(0).toUpperCase() || "P";

  let stockBadgeLabel = copy.pdp.checkingStock;
  let stockBadgeTone = {
    backgroundColor: "var(--hg-surface-muted)",
    color: "var(--hg-ink-muted)",
  };
  if (liveStockQty !== null) {
    if (liveStockQty <= 0) {
      stockBadgeLabel = copy.pdp.outOfStock;
      stockBadgeTone = {
        backgroundColor: "#FEE2E2",
        color: "#991B1B",
      };
    } else if (liveStockQty <= 5) {
      stockBadgeLabel = `${copy.pdp.onlyLeftPrefix} ${String(liveStockQty)} ${copy.pdp.onlyLeftSuffix}`;
      stockBadgeTone = {
        backgroundColor: "#FEF3C7",
        color: "#92400E",
      };
    } else {
      stockBadgeLabel = copy.pdp.inStock;
      stockBadgeTone = {
        backgroundColor: "#DCFCE7",
        color: "#166534",
      };
    }
  }

  const pdpDiscountPercent =
    selectedVariant &&
    selectedVariant.compareAtPaisa !== null &&
    selectedVariant.compareAtPaisa > selectedVariant.pricePaisa
      ? Math.round(
          ((selectedVariant.compareAtPaisa - selectedVariant.pricePaisa) /
            selectedVariant.compareAtPaisa) *
            100,
        )
      : null;

  return (
    <div className="space-y-6">
      {/* Breadcrumb Trail */}
      <nav
        aria-label="Breadcrumb"
        className="flex flex-wrap items-center gap-1.5 text-xs"
        style={{ color: "var(--hg-ink-muted)" }}
      >
        <Link
          href="/"
          className="inline-flex min-h-[40px] items-center hover:underline"
          style={{ color: "var(--hg-ink)" }}
        >
          {locale === "bn" ? "হোম" : "Home"}
        </Link>
        <span aria-hidden="true">/</span>
        <Link
          href={`/catalog?category=${detail.product.categorySlug}`}
          className="inline-flex min-h-[40px] items-center hover:underline"
          style={{ color: "var(--hg-ink)" }}
        >
          {categoryName}
        </Link>
        <span aria-hidden="true">/</span>
        <span className="truncate font-medium">{productTitle}</span>
      </nav>

      <div className="grid gap-8 lg:grid-cols-2">
        {/* Gallery */}
        <div className="space-y-3">
        <div
          className="relative mx-auto aspect-[4/5] w-full max-w-[260px] overflow-hidden border sm:max-w-[360px] lg:max-w-none"
          style={{
            backgroundColor: "var(--hg-surface-muted)",
            borderColor: "var(--hg-border)",
            borderRadius: "var(--hg-card-radius)",
          }}
        >
          {activeMedia?.publicUrl ? (
            <Image
              src={activeMedia.publicUrl}
              alt={activeMedia.altText || productTitle}
              fill
              unoptimized
              preload
              fetchPriority="high"
              sizes="(max-width: 1024px) 100vw, 50vw"
              className="object-cover"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-6">
              <span
                className="inline-flex h-24 w-24 items-center justify-center rounded-full border text-3xl font-bold shadow-sm"
                style={{
                  backgroundColor: swatchColor,
                  borderColor: "var(--hg-border)",
                  color: "var(--hg-ink)",
                }}
              >
                {monogram}
              </span>
              {selectedVariant ? (
                <span
                  className="text-sm font-medium"
                  style={{ color: "var(--hg-ink-muted)" }}
                >
                  {selectedVariant.title}
                </span>
              ) : null}
            </div>
          )}
        </div>

        {orderedMedia.length > 1 ? (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {orderedMedia.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSelectedMediaId(item.id);
                }}
                className="relative h-20 w-16 shrink-0 overflow-hidden border"
                style={{
                  borderColor:
                    activeMedia?.id === item.id
                      ? "var(--hg-accent)"
                      : "var(--hg-border)",
                  borderWidth: activeMedia?.id === item.id ? "2px" : "1px",
                  borderRadius: "var(--hg-radius)",
                }}
              >
                {item.publicUrl ? (
                  <Image
                    src={item.publicUrl}
                    alt={item.altText || productTitle}
                    fill
                    unoptimized
                    sizes="64px"
                    className="object-cover"
                  />
                ) : null}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {/* Buy Box */}
      <div className="space-y-6">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Link
              href={`/catalog?category=${detail.product.categorySlug}`}
              className="inline-flex min-h-[40px] items-center text-xs font-semibold uppercase tracking-wide hover:underline"
              style={{ color: "var(--hg-ink-muted)" }}
            >
              {categoryName}
            </Link>
            <button
              type="button"
              onClick={() => {
                if (typeof window !== "undefined") {
                  void navigator.clipboard
                    .writeText(window.location.href)
                    .then(() => {
                      setCopiedLink(true);
                      setTimeout(() => {
                        setCopiedLink(false);
                      }, 2000);
                    })
                    .catch(() => undefined);
                }
              }}
              className="inline-flex min-h-[40px] items-center border px-3 py-1.5 text-xs font-medium transition-opacity hover:opacity-80"
              style={{
                borderColor: "var(--hg-border)",
                borderRadius: "var(--hg-button-radius)",
                color: "var(--hg-ink-muted)",
              }}
            >
              {copiedLink
                ? locale === "bn"
                  ? "লিংক কপি হয়েছে"
                  : "Link copied"
                : locale === "bn"
                  ? "শেয়ার"
                  : "Share"}
            </button>
          </div>
          <h1
            className={`text-2xl sm:text-3xl ${headingClass}`}
            style={{
              color: "var(--hg-ink)",
              fontFamily: "var(--hg-font-display)",
            }}
          >
            {productTitle}
          </h1>

          {/* Fixed-height live stock badge */}
          <div className="flex h-7 items-center gap-3">
            <span
              data-testid="pdp-stock-badge"
              className="inline-flex h-7 items-center rounded-full px-3 text-xs font-semibold"
              style={stockBadgeTone}
            >
              {stockBadgeLabel}
            </span>
            {selectedVariant ? (
              <span
                className="text-xs"
                style={{ color: "var(--hg-ink-muted)" }}
              >
                {copy.pdp.skuLabel}: {selectedVariant.sku}
              </span>
            ) : null}
          </div>
        </div>

        {/* Price */}
        {selectedVariant ? (
          <div className="flex flex-wrap items-baseline gap-3">
            <span
              data-testid="pdp-unit-price"
              className="text-2xl font-bold tabular-nums"
              style={{ color: "var(--hg-ink)" }}
            >
              {formatBdtFromPaisa(selectedVariant.pricePaisa, locale)}
            </span>
            {selectedVariant.compareAtPaisa !== null &&
            selectedVariant.compareAtPaisa > selectedVariant.pricePaisa ? (
              <>
                <span
                  className="text-base line-through tabular-nums"
                  style={{ color: "var(--hg-ink-muted)" }}
                >
                  {formatBdtFromPaisa(selectedVariant.compareAtPaisa, locale)}
                </span>
                {pdpDiscountPercent !== null && pdpDiscountPercent > 0 ? (
                  <span
                    className="rounded-full px-2 py-0.5 text-xs font-semibold"
                    style={{
                      backgroundColor: "var(--hg-ink)",
                      color: "var(--hg-surface)",
                    }}
                  >
                    -{String(pdpDiscountPercent)}%
                  </span>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}

        {/* Variant & Color Swatches */}
        {detail.variants.length > 0 ? (
          <div className="space-y-2.5">
            <p className="text-sm font-semibold" style={{ color: "var(--hg-ink)" }}>
              {copy.pdp.selectVariant}
            </p>
            <div className="flex flex-wrap gap-2">
              {detail.variants.map((variant) => {
                const isSelected = selectedVariant?.id === variant.id;
                const hex = variant.optionsJson.color_hex;
                const variantStock =
                  liveStockMap !== null ? (liveStockMap[variant.id] ?? 0) : null;

                return (
                  <button
                    key={variant.id}
                    type="button"
                    data-testid={`variant-option-${variant.id}`}
                    aria-pressed={isSelected}
                    onClick={() => {
                      handleSelectVariant(variant.id);
                    }}
                    className="inline-flex min-h-[40px] items-center gap-2 border px-3.5 py-2 text-sm font-medium transition-all"
                    style={{
                      borderColor: isSelected
                        ? "var(--hg-accent)"
                        : "var(--hg-border)",
                      backgroundColor: isSelected
                        ? "var(--hg-surface-muted)"
                        : "var(--hg-surface)",
                      color: "var(--hg-ink)",
                      borderWidth: isSelected ? "2px" : "1px",
                      borderRadius: "var(--hg-button-radius)",
                      opacity: variantStock === 0 ? 0.6 : 1,
                    }}
                  >
                    {hex ? (
                      <span
                        aria-hidden="true"
                        className="h-4 w-4 rounded-full border"
                        style={{
                          backgroundColor: hex,
                          borderColor: "var(--hg-border)",
                        }}
                      />
                    ) : null}
                    <span>{variant.title}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Volume Bundles */}
        {detail.volumeBundles.length > 0 ? (
          <div
            className="space-y-2 border p-3.5"
            style={{
              backgroundColor: "var(--hg-surface-muted)",
              borderColor: "var(--hg-border)",
              borderRadius: "var(--hg-card-radius)",
            }}
          >
            <p className="text-xs font-semibold uppercase" style={{ color: "var(--hg-ink)" }}>
              {copy.pdp.volumeBundlesTitle}
            </p>
            <div className="flex flex-wrap gap-2">
              {detail.volumeBundles.map((bundle) => {
                const label =
                  bundle.discountType === "fixed_paisa"
                    ? `${copy.pdp.buyAtLeast} ${String(bundle.minQty)} — ${copy.pdp.saveFlat} ${formatBdtFromPaisa(bundle.discountValue, locale)}`
                    : `${copy.pdp.buyAtLeast} ${String(bundle.minQty)} — ${String(Math.round(bundle.discountValue / 100))}% ${copy.pdp.savePercent}`;
                const isActiveTier = effectiveQty >= bundle.minQty;
                return (
                  <button
                    key={bundle.id}
                    type="button"
                    onClick={() => {
                      const targetQty =
                        liveStockQty !== null
                          ? Math.min(bundle.minQty, Math.max(1, liveStockQty))
                          : bundle.minQty;
                      setQty(targetQty);
                      setAddedNotice(false);
                    }}
                    className="inline-flex min-h-[40px] items-center border px-3 py-1.5 text-xs font-semibold transition-colors"
                    style={
                      isActiveTier
                        ? {
                            backgroundColor: "var(--hg-accent)",
                            color: "var(--hg-accent-fg)",
                            borderColor: "var(--hg-accent)",
                            borderRadius: "var(--hg-button-radius)",
                          }
                        : {
                            backgroundColor: "var(--hg-surface)",
                            color: "var(--hg-ink)",
                            borderColor: "var(--hg-border)",
                            borderRadius: "var(--hg-button-radius)",
                          }
                    }
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Quantity + CTA */}
        <div className="space-y-3">
          <div className="flex items-center gap-4">
            <span className="text-sm font-semibold" style={{ color: "var(--hg-ink)" }}>
              {copy.pdp.quantity}
            </span>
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
                  setQty((prev) => Math.max(1, prev - 1));
                  setAddedNotice(false);
                }}
                disabled={effectiveQty <= 1 || liveStockQty === 0}
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center px-3 py-1.5 text-base font-bold disabled:opacity-40"
              >
                -
              </button>
              <span
                data-testid="pdp-qty-value"
                className="min-w-[2.5rem] text-center text-sm font-semibold tabular-nums"
              >
                {effectiveQty}
              </span>
              <button
                type="button"
                aria-label="Increase quantity"
                onClick={() => {
                  setQty((prev) => Math.min(maxAllowedQty, prev + 1));
                  setAddedNotice(false);
                }}
                disabled={
                  liveStockQty === null ||
                  liveStockQty <= 0 ||
                  effectiveQty >= maxAllowedQty
                }
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center px-3 py-1.5 text-base font-bold disabled:opacity-40"
              >
                +
              </button>
            </div>

            {bundleDiscountPaisa > 0 ? (
              <span className="text-sm font-semibold tabular-nums" style={{ color: "var(--hg-ink)" }}>
                {formatBdtFromPaisa(lineTotalPaisa, locale)} (
                -{formatBdtFromPaisa(bundleDiscountPaisa, locale)})
              </span>
            ) : null}
          </div>

          <button
            type="button"
            data-testid="pdp-add-to-cart"
            onClick={handleAddToCart}
            disabled={
              !selectedVariant || liveStockQty === null || liveStockQty <= 0
            }
            className="w-full px-6 py-3 text-sm font-semibold transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto sm:min-w-[16rem]"
            style={{
              backgroundColor: "var(--hg-accent)",
              color: "var(--hg-accent-fg)",
              borderRadius: "var(--hg-button-radius)",
            }}
          >
            {liveStockQty === 0 ? copy.pdp.outOfStock : copy.pdp.addToCart}
          </button>

          {addedNotice ? (
            <div className="flex items-center gap-3 text-sm font-medium">
              <span style={{ color: "var(--hg-ink)" }}>
                {copy.pdp.addedToCart}
              </span>
              <Link
                href="/cart"
                className="underline"
                style={{ color: "var(--hg-ink)" }}
              >
                {copy.nav.cart} →
              </Link>
            </div>
          ) : null}
        </div>

        {/* Delivery & Payment Assurance */}
        <div
          className="grid gap-2.5 border p-3.5 text-xs sm:grid-cols-2"
          style={{
            backgroundColor: "var(--hg-surface-muted)",
            borderColor: "var(--hg-border)",
            borderRadius: "var(--hg-card-radius)",
          }}
        >
          <div>
            <p className="font-semibold" style={{ color: "var(--hg-ink)" }}>
              {locale === "bn" ? "ডেলিভারি সুবিধা" : "Nationwide Courier"}
            </p>
            <p className="mt-0.5" style={{ color: "var(--hg-ink-muted)" }}>
              {locale === "bn"
                ? "স্টেডফাস্ট কুরিয়ারে ৬৪ জেলায় দ্রুত ডেলিভারি"
                : "Fast Steadfast dispatch across all 64 districts"}
            </p>
          </div>
          <div>
            <p className="font-semibold" style={{ color: "var(--hg-ink)" }}>
              {locale === "bn" ? "পেমেন্ট অপশন" : "Flexible Payment"}
            </p>
            <p className="mt-0.5" style={{ color: "var(--hg-ink-muted)" }}>
              {locale === "bn"
                ? "ক্যাশ অন ডেলিভারি · বিকাশ / নগদ · কার্ড"
                : "Cash on Delivery · bKash / Nagad · Online Pay"}
            </p>
          </div>
        </div>

        {/* Description */}
        {productDescription ? (
          <div
            className="space-y-2 border-t pt-5"
            style={{ borderColor: "var(--hg-border)" }}
          >
            <h2 className="text-sm font-semibold" style={{ color: "var(--hg-ink)" }}>
              {copy.pdp.descriptionTitle}
            </h2>
            <p
              className="whitespace-pre-line text-sm"
              style={{
                color: "var(--hg-ink-muted)",
                lineHeight: "var(--hg-body-line-height)",
              }}
            >
              {productDescription}
            </p>
          </div>
        ) : null}
      </div>
      </div>
    </div>
  );
}
