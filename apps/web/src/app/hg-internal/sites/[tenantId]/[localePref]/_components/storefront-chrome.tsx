"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { STOREFRONT_COPY, type StoreLocale } from "@haatghor/shared";
import { useTenantCart } from "@/lib/cart-store";

function StoreMonogram({ displayName }: { displayName: string }) {
  const letter = displayName.trim().charAt(0).toUpperCase() || "H";
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-sm font-bold shadow-xs sm:h-9 sm:w-9"
      style={{
        backgroundColor: "var(--hg-accent)",
        color: "var(--hg-accent-fg)",
      }}
    >
      {letter}
    </span>
  );
}

export function StorefrontHeader({
  tenantId,
  displayName,
  logoUrl,
  locale,
}: {
  tenantId: string;
  displayName: string;
  logoUrl: string | null;
  locale: StoreLocale;
}) {
  const [switchingTo, setSwitchingTo] = useState<StoreLocale | null>(null);
  const { totalCount } = useTenantCart(tenantId);
  const copy = STOREFRONT_COPY[locale];

  const announcementText =
    locale === "bn"
      ? "সারা বাংলাদেশে ক্যাশ অন ডেলিভারি · বিকাশ, নগদ ও অনলাইন পেমেন্ট গ্রহণযোগ্য"
      : "Nationwide Delivery Across Bangladesh · Cash on Delivery, bKash, Nagad & Cards";

  async function handleLocaleSwitch(nextLocale: StoreLocale): Promise<void> {
    if (nextLocale === locale || switchingTo !== null) {
      return;
    }
    setSwitchingTo(nextLocale);
    try {
      const response = await fetch("/api/storefront/locale", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale: nextLocale }),
      });
      if (response.ok) {
        window.location.reload();
        return;
      }
      setSwitchingTo(null);
    } catch {
      setSwitchingTo(null);
    }
  }

  return (
    <>
      <div
        className="border-b px-4 py-1.5 text-center text-[11px] font-medium sm:text-xs"
        style={{
          backgroundColor: "var(--hg-accent)",
          color: "var(--hg-accent-fg)",
          borderColor: "var(--hg-border)",
        }}
      >
        {announcementText}
      </div>

      <header
        className="sticky top-0 z-30 border-b backdrop-blur-md"
        style={{
          backgroundColor: "var(--hg-surface)",
          borderColor: "var(--hg-border)",
        }}
      >
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2.5 sm:gap-4 sm:px-6">
          <Link
            href="/"
            className="inline-flex min-h-[40px] min-w-0 items-center gap-2 focus:outline-none focus-visible:ring-2"
          >
            {logoUrl ? (
              <Image
                src={logoUrl}
                alt={displayName}
                width={36}
                height={36}
                unoptimized
                className="h-8 w-8 shrink-0 rounded-md object-cover sm:h-9 sm:w-9"
              />
            ) : (
              <StoreMonogram displayName={displayName} />
            )}
            <span
              className="truncate text-sm font-semibold sm:text-lg"
              style={{
                color: "var(--hg-ink)",
                fontFamily: "var(--hg-font-display)",
              }}
            >
              {displayName}
            </span>
          </Link>

          <nav
            aria-label="Storefront navigation"
            className="flex shrink-0 items-center gap-1 sm:gap-3"
          >
            <Link
              href="/"
              className="hidden min-h-[40px] items-center rounded px-2 py-1.5 text-sm font-medium transition-opacity hover:opacity-80 sm:inline-flex"
              style={{ color: "var(--hg-ink)" }}
            >
              {locale === "bn" ? "হোম" : "Home"}
            </Link>

            <Link
              href="/catalog"
              className="inline-flex min-h-[40px] items-center rounded px-2 py-1.5 text-xs font-medium transition-opacity hover:opacity-80 sm:text-sm"
              style={{ color: "var(--hg-ink)" }}
            >
              {copy.nav.catalog}
            </Link>

            <div
              role="group"
              aria-label={copy.nav.languageLabel}
              className="inline-flex overflow-hidden border text-xs font-semibold"
              style={{
                borderColor: "var(--hg-border)",
                borderRadius: "var(--hg-button-radius)",
              }}
            >
              <button
                type="button"
                onClick={() => {
                  void handleLocaleSwitch("en");
                }}
                disabled={switchingTo !== null}
                aria-pressed={locale === "en"}
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center px-2 py-1.5 transition-colors sm:px-2.5"
                style={
                  locale === "en"
                    ? {
                        backgroundColor: "var(--hg-accent)",
                        color: "var(--hg-accent-fg)",
                      }
                    : {
                        backgroundColor: "var(--hg-surface)",
                        color: "var(--hg-ink-muted)",
                      }
                }
              >
                {copy.nav.switchToEn}
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleLocaleSwitch("bn");
                }}
                disabled={switchingTo !== null}
                aria-pressed={locale === "bn"}
                className="inline-flex min-h-[40px] min-w-[44px] items-center justify-center px-2 py-1.5 transition-colors sm:px-2.5"
                style={
                  locale === "bn"
                    ? {
                        backgroundColor: "var(--hg-accent)",
                        color: "var(--hg-accent-fg)",
                      }
                    : {
                        backgroundColor: "var(--hg-surface)",
                        color: "var(--hg-ink-muted)",
                      }
                }
              >
                {copy.nav.switchToBn}
              </button>
            </div>

            <Link
              href="/cart"
              data-testid="header-cart-link"
              className="inline-flex min-h-[40px] min-w-[4.25rem] items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold transition-opacity hover:opacity-90 sm:px-3 sm:text-sm"
              style={{
                backgroundColor: "var(--hg-accent)",
                color: "var(--hg-accent-fg)",
                borderRadius: "var(--hg-button-radius)",
              }}
            >
              <span>{copy.nav.cart}</span>
              <span
                data-testid="header-cart-count"
                className="inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-black/15 px-1.5 text-xs tabular-nums"
              >
                {totalCount}
              </span>
            </Link>
          </nav>
        </div>
      </header>
    </>
  );
}

export function StorefrontFooter({
  displayName,
  tagline,
  locale = "en",
}: {
  displayName: string;
  tagline: string;
  locale?: StoreLocale;
}) {
  const isBn = locale === "bn";
  const paymentPills = isBn
    ? ["ক্যাশ অন ডেলিভারি", "বিকাশ", "নগদ", "SSLCommerz"]
    : ["COD", "bKash", "Nagad", "SSLCommerz"];

  return (
    <footer
      className="mt-auto border-t"
      style={{
        backgroundColor: "var(--hg-surface-muted)",
        borderColor: "var(--hg-border)",
      }}
    >
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-3 sm:px-6">
        <div className="space-y-2">
          <p
            className="text-base font-semibold"
            style={{ color: "var(--hg-ink)", fontFamily: "var(--hg-font-display)" }}
          >
            {displayName}
          </p>
          {tagline ? (
            <p className="text-xs leading-relaxed" style={{ color: "var(--hg-ink-muted)" }}>
              {tagline}
            </p>
          ) : null}
        </div>

        <div className="space-y-1 text-xs">
          <p className="font-semibold uppercase tracking-wider" style={{ color: "var(--hg-ink)" }}>
            {isBn ? "স্টোরফ্রন্ট" : "Storefront"}
          </p>
          <ul className="space-y-0.5" style={{ color: "var(--hg-ink-muted)" }}>
            <li>
              <Link href="/" className="-mx-2 inline-flex min-h-[40px] min-w-[40px] items-center px-2 hover:underline">
                {isBn ? "হোম" : "Home"}
              </Link>
            </li>
            <li>
              <Link href="/catalog" className="-mx-2 inline-flex min-h-[40px] min-w-[40px] items-center px-2 hover:underline">
                {isBn ? "ক্যাটালগ" : "Catalog"}
              </Link>
            </li>
            <li>
              <Link href="/cart" className="-mx-2 inline-flex min-h-[40px] min-w-[40px] items-center px-2 hover:underline">
                {isBn ? "শপিং কার্ট" : "Shopping Cart"}
              </Link>
            </li>
          </ul>
        </div>

        <div className="space-y-2.5 text-xs">
          <p className="font-semibold uppercase tracking-wider" style={{ color: "var(--hg-ink)" }}>
            {isBn ? "পেমেন্ট মাধ্যম" : "Accepted Payments"}
          </p>
          <div className="flex flex-wrap gap-1.5">
            {paymentPills.map((pill) => (
              <span
                key={pill}
                className="border px-2.5 py-1 text-[11px] font-semibold"
                style={{
                  backgroundColor: "var(--hg-surface)",
                  borderColor: "var(--hg-border)",
                  borderRadius: "var(--hg-button-radius)",
                  color: "var(--hg-ink)",
                }}
              >
                {pill}
              </span>
            ))}
          </div>
          <p className="pt-2 text-[11px]" style={{ color: "var(--hg-ink-muted)" }}>
            {isBn ? "পাওয়ার্ড বাই হাটঘর" : "Powered by Haatghor"}
          </p>
        </div>
      </div>
    </footer>
  );
}
