import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import {
  formatBdtFromPaisa,
  pickLocalizedText,
  STOREFRONT_COPY,
} from "@haatghor/shared";
import { STOREFRONT_THEME_TOKENS } from "@haatghor/ui";
import { getStorefrontCatalogCached } from "@/lib/storefront-cache";
import {
  requireActiveStorefrontContext,
  resolveCachedStorefrontShell,
} from "@/lib/storefront-context";
import { CatalogGrid } from "./_components/catalog-grid";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tenantId: string; localePref: string }>;
}): Promise<Metadata> {
  const { tenantId, localePref } = await params;
  const ctx = await resolveCachedStorefrontShell(tenantId, localePref);
  return {
    title: { absolute: ctx.profile.displayName },
    description:
      ctx.profile.tagline || `${ctx.profile.displayName} online storefront`,
  };
}

async function StorefrontHomeContent({
  params,
}: {
  params: Promise<{ tenantId: string; localePref: string }>;
}) {
  const { tenantId, localePref } = await params;
  const ctx = await requireActiveStorefrontContext(tenantId, localePref);
  const catalog = await getStorefrontCatalogCached(ctx.tenantId);
  const copy = STOREFRONT_COPY[ctx.effectiveLocale];
  const tokens = STOREFRONT_THEME_TOKENS[ctx.themePreset];
  const heroSpotlight = catalog.products[0] ?? null;

  const trustPillars =
    ctx.effectiveLocale === "bn"
      ? [
          {
            title: "ক্যাশ অন ডেলিভারি",
            sub: "পণ্য হাতে পেয়ে টাকা পরিশোধ",
          },
          {
            title: "বিকাশ · নগদ · কার্ড",
            sub: "নিরাপদ পেমেন্ট অপশন",
          },
          {
            title: "সারা দেশে ডেলিভারি",
            sub: "৬৪ জেলায় দ্রুত কুরিয়ার",
          },
          {
            title: "মানসম্মত আসল পণ্য",
            sub: "ভেরিফায়েড মার্চেন্ট কালেকশন",
          },
        ]
      : [
          {
            title: "Cash on Delivery",
            sub: "Pay safely at your doorstep",
          },
          {
            title: "bKash · Nagad · Card",
            sub: "Verified digital payments",
          },
          {
            title: "Nationwide Courier",
            sub: "Fast dispatch to 64 districts",
          },
          {
            title: "Authentic Craft",
            sub: "Direct from verified merchant",
          },
        ];

  return (
    <div className="space-y-10">
      {/* Editorial Split Hero */}
      <section
        className="grid items-center gap-6 border p-6 sm:p-10 lg:grid-cols-12"
        style={{
          backgroundColor: "var(--hg-surface-muted)",
          borderColor: "var(--hg-border)",
          borderRadius: "var(--hg-card-radius)",
        }}
      >
        <div className="space-y-4 lg:col-span-7">
          <span
            className="inline-flex items-center gap-1.5 border px-3 py-1 text-[11px] font-semibold uppercase tracking-wider"
            style={{
              backgroundColor: "var(--hg-surface)",
              borderColor: "var(--hg-border)",
              borderRadius: "var(--hg-button-radius)",
              color: "var(--hg-ink-muted)",
            }}
          >
            {ctx.effectiveLocale === "bn" ? "স্বাগতম" : "Official Storefront"}
          </span>

          <h1
            className={`text-3xl leading-tight sm:text-4xl lg:text-[2.65rem] ${tokens.headingClass}`}
            style={{
              color: "var(--hg-ink)",
              fontFamily: "var(--hg-font-display)",
            }}
          >
            {ctx.profile.displayName}
          </h1>

          {ctx.profile.tagline ? (
            <p
              className="max-w-xl text-base leading-relaxed"
              style={{ color: "var(--hg-ink-muted)" }}
            >
              {ctx.profile.tagline}
            </p>
          ) : null}

          <form
            action="/catalog"
            method="GET"
            className="flex flex-col gap-2 pt-2 sm:flex-row"
          >
            <input
              type="search"
              name="q"
              maxLength={100}
              placeholder={copy.catalog.searchPlaceholder}
              aria-label={copy.catalog.searchPlaceholder}
              className="min-h-[42px] min-w-0 flex-1 border px-3.5 py-2.5 text-sm"
              style={{
                backgroundColor: "var(--hg-surface)",
                borderColor: "var(--hg-border)",
                borderRadius: "var(--hg-button-radius)",
                color: "var(--hg-ink)",
              }}
            />
            <button
              type="submit"
              className="min-h-[42px] px-5 py-2.5 text-sm font-semibold transition-opacity hover:opacity-90"
              style={{
                backgroundColor: "var(--hg-accent)",
                color: "var(--hg-accent-fg)",
                borderRadius: "var(--hg-button-radius)",
              }}
            >
              {copy.catalog.searchButton}
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-4 pt-1">
            <Link
              href="/catalog"
              className="inline-flex min-h-[40px] items-center gap-1.5 border px-4 py-2 text-xs font-semibold transition-opacity hover:opacity-85"
              style={{
                backgroundColor: "var(--hg-surface)",
                borderColor: "var(--hg-border)",
                borderRadius: "var(--hg-button-radius)",
                color: "var(--hg-ink)",
              }}
            >
              {copy.home.browseCatalog} →
            </Link>
            <span className="text-xs font-medium" style={{ color: "var(--hg-ink-muted)" }}>
              {String(catalog.products.length)}{" "}
              {ctx.effectiveLocale === "bn" ? "টি পণ্য" : "curated items"}
            </span>
          </div>
        </div>

        {/* Curated Hero Spotlight Card */}
        {heroSpotlight ? (
          <Link
            href={`/products/${heroSpotlight.slug}`}
            className="group flex items-center gap-4 border p-3.5 transition hover:shadow-md lg:col-span-5"
            style={{
              backgroundColor: "var(--hg-surface)",
              borderColor: "var(--hg-border)",
              borderRadius: "var(--hg-card-radius)",
            }}
          >
            <div
              className="relative aspect-[4/5] w-28 shrink-0 overflow-hidden sm:w-32"
              style={{
                backgroundColor: "var(--hg-surface-muted)",
                borderRadius: "var(--hg-radius)",
              }}
            >
              {heroSpotlight.primaryImageUrl ? (
                <Image
                  src={heroSpotlight.primaryImageUrl}
                  alt={
                    heroSpotlight.primaryImageAlt ||
                    pickLocalizedText(
                      ctx.effectiveLocale,
                      heroSpotlight.titleEn,
                      heroSpotlight.titleBn,
                    )
                  }
                  fill
                  unoptimized
                  sizes="128px"
                  className="object-cover transition-transform duration-300 group-hover:scale-105"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  <span
                    className="inline-flex h-12 w-12 items-center justify-center rounded-full text-lg font-bold"
                    style={{
                      backgroundColor:
                        heroSpotlight.swatchHexes[0] ?? "var(--hg-accent)",
                      color: "var(--hg-accent-fg)",
                    }}
                  >
                    {pickLocalizedText(
                      ctx.effectiveLocale,
                      heroSpotlight.titleEn,
                      heroSpotlight.titleBn,
                    )
                      .charAt(0)
                      .toUpperCase()}
                  </span>
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 space-y-1.5">
              <p
                className="text-[10px] font-semibold uppercase tracking-wider"
                style={{ color: "var(--hg-ink-muted)" }}
              >
                {ctx.effectiveLocale === "bn" ? "স্পটলাইট" : "Featured Pick"}
              </p>
              <p
                className={`line-clamp-2 text-sm sm:text-base ${tokens.headingClass}`}
                style={{ color: "var(--hg-ink)" }}
              >
                {pickLocalizedText(
                  ctx.effectiveLocale,
                  heroSpotlight.titleEn,
                  heroSpotlight.titleBn,
                )}
              </p>
              {heroSpotlight.minPricePaisa !== null ? (
                <p
                  className="text-sm font-bold tabular-nums"
                  style={{ color: "var(--hg-ink)" }}
                >
                  {formatBdtFromPaisa(
                    heroSpotlight.minPricePaisa,
                    ctx.effectiveLocale,
                  )}
                </p>
              ) : null}
              <span
                className="inline-block text-xs font-semibold underline"
                style={{ color: "var(--hg-ink)" }}
              >
                {ctx.effectiveLocale === "bn" ? "বিস্তারিত দেখুন" : "View item"} →
              </span>
            </div>
          </Link>
        ) : null}
      </section>

      {/* 4-Column Commerce Trust Strip */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {trustPillars.map((pillar, idx) => (
          <div
            key={pillar.title}
            className="flex items-start gap-3 border p-3.5"
            style={{
              backgroundColor: "var(--hg-surface)",
              borderColor: "var(--hg-border)",
              borderRadius: "var(--hg-card-radius)",
            }}
          >
            <span
              aria-hidden="true"
              className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md"
              style={{
                backgroundColor: "var(--hg-surface-muted)",
                color: "var(--hg-ink)",
              }}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                className="h-4 w-4"
              >
                {idx === 0 ? (
                  <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
                ) : idx === 1 ? (
                  <rect x="2" y="5" width="20" height="14" rx="2" />
                ) : idx === 2 ? (
                  <path d="M5 17H3V6h11v11m-4 0h4m4 0h2v-6l-3-4h-3v10" />
                ) : (
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                )}
              </svg>
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold sm:text-sm" style={{ color: "var(--hg-ink)" }}>
                {pillar.title}
              </p>
              <p className="mt-0.5 text-[11px]" style={{ color: "var(--hg-ink-muted)" }}>
                {pillar.sub}
              </p>
            </div>
          </div>
        ))}
      </section>

      {/* Category Strip */}
      {catalog.categories.length > 0 ? (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2
              className={`text-lg ${tokens.headingClass}`}
              style={{ color: "var(--hg-ink)" }}
            >
              {copy.home.categoriesTitle}
            </h2>
            <Link
              href="/catalog"
              className="inline-flex min-h-[40px] items-center text-xs font-semibold underline"
              style={{ color: "var(--hg-ink-muted)" }}
            >
              {copy.home.viewAll}
            </Link>
          </div>
          <div className="flex flex-wrap gap-2">
            {catalog.categories.map((category) => (
              <Link
                key={category.id}
                href={`/catalog?category=${category.slug}`}
                className="inline-flex min-h-[40px] items-center border px-4 py-2 text-sm font-medium transition-opacity hover:opacity-80"
                style={{
                  backgroundColor: "var(--hg-surface)",
                  borderColor: "var(--hg-border)",
                  borderRadius: "var(--hg-button-radius)",
                  color: "var(--hg-ink)",
                }}
              >
                {pickLocalizedText(
                  ctx.effectiveLocale,
                  category.nameEn,
                  category.nameBn,
                )}
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {/* Active Products */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2
            className={`text-xl ${tokens.headingClass}`}
            style={{ color: "var(--hg-ink)" }}
          >
            {copy.home.featuredProducts}
          </h2>
          <Link
            href="/catalog"
            className="inline-flex min-h-[40px] items-center text-sm font-semibold underline"
            style={{ color: "var(--hg-ink-muted)" }}
          >
            {copy.home.viewAll}
          </Link>
        </div>
        <CatalogGrid
          products={catalog.products.slice(0, 8)}
          locale={ctx.effectiveLocale}
          headingClass={tokens.headingClass}
        />
      </section>
    </div>
  );
}

export default function StorefrontHomePage({
  params,
}: {
  params: Promise<{ tenantId: string; localePref: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="space-y-6">
          <div className="h-56 animate-pulse rounded-lg bg-black/5" />
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="aspect-[4/5] animate-pulse rounded-lg bg-black/5" />
            <div className="aspect-[4/5] animate-pulse rounded-lg bg-black/5" />
          </div>
        </div>
      }
    >
      <StorefrontHomeContent params={params} />
    </Suspense>
  );
}
