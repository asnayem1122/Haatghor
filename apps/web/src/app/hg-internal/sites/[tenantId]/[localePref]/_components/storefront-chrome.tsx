"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { STOREFRONT_COPY, type StoreLocale } from "@haatghor/shared";
import { useTenantCart } from "@/lib/cart-store";

function StoreMonogram({ displayName }: { displayName: string }) {
  const letter = displayName.trim().charAt(0).toUpperCase() || "H";
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-sm font-bold"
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
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [switchingTo, setSwitchingTo] = useState<StoreLocale | null>(null);
  const { totalCount } = useTenantCart(tenantId);
  const copy = STOREFRONT_COPY[locale];

  async function handleLocaleSwitch(nextLocale: StoreLocale): Promise<void> {
    if (nextLocale === locale || isPending) {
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
        startTransition(() => {
          router.refresh();
        });
      }
    } finally {
      setSwitchingTo(null);
    }
  }

  return (
    <header
      className="sticky top-0 z-30 border-b backdrop-blur-sm"
      style={{
        backgroundColor: "var(--hg-surface)",
        borderColor: "var(--hg-border)",
      }}
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <Link
          href="/"
          className="flex min-w-0 items-center gap-2.5 focus:outline-none focus-visible:ring-2"
        >
          {logoUrl ? (
            <Image
              src={logoUrl}
              alt={displayName}
              width={36}
              height={36}
              unoptimized
              className="h-9 w-9 shrink-0 rounded-md object-cover"
            />
          ) : (
            <StoreMonogram displayName={displayName} />
          )}
          <span
            className="truncate text-base font-semibold sm:text-lg"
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
          className="flex shrink-0 items-center gap-2 sm:gap-4"
        >
          <Link
            href="/catalog"
            className="rounded px-2 py-1.5 text-sm font-medium transition-opacity hover:opacity-80"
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
              disabled={isPending || switchingTo !== null}
              aria-pressed={locale === "en"}
              className="px-2.5 py-1.5 transition-colors"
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
              disabled={isPending || switchingTo !== null}
              aria-pressed={locale === "bn"}
              className="px-2.5 py-1.5 transition-colors"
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
            className="inline-flex min-w-[4.5rem] items-center justify-center gap-1.5 px-3 py-1.5 text-sm font-semibold transition-opacity hover:opacity-90"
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
  );
}

export function StorefrontFooter({
  displayName,
  tagline,
}: {
  displayName: string;
  tagline: string;
}) {
  return (
    <footer
      className="mt-auto border-t"
      style={{
        backgroundColor: "var(--hg-surface-muted)",
        borderColor: "var(--hg-border)",
      }}
    >
      <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-2 px-4 py-6 text-sm sm:flex-row sm:items-center sm:px-6">
        <div>
          <p className="font-semibold" style={{ color: "var(--hg-ink)" }}>
            {displayName}
          </p>
          {tagline ? (
            <p className="text-xs" style={{ color: "var(--hg-ink-muted)" }}>
              {tagline}
            </p>
          ) : null}
        </div>
        <p className="text-xs" style={{ color: "var(--hg-ink-muted)" }}>
          Haatghor Storefront
        </p>
      </div>
    </footer>
  );
}
