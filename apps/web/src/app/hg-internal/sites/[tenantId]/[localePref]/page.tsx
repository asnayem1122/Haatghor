import Link from "next/link";
import { Suspense } from "react";
import { pickLocalizedText, STOREFRONT_COPY } from "@haatghor/shared";
import { STOREFRONT_THEME_TOKENS } from "@haatghor/ui";
import { getStorefrontCatalogCached } from "@/lib/storefront-cache";
import { requireActiveStorefrontContext } from "@/lib/storefront-context";
import { CatalogGrid } from "./_components/catalog-grid";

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

  return (
    <div className="space-y-8">
      {/* Branded Hero */}
      <section
        className="border p-6 sm:p-10"
        style={{
          backgroundColor: "var(--hg-surface-muted)",
          borderColor: "var(--hg-border)",
          borderRadius: "var(--hg-card-radius)",
        }}
      >
        <div className="max-w-2xl space-y-4">
          <h1
            className={`text-3xl sm:text-4xl ${tokens.headingClass}`}
            style={{
              color: "var(--hg-ink)",
              fontFamily: "var(--hg-font-display)",
            }}
          >
            {ctx.profile.displayName}
          </h1>
          {ctx.profile.tagline ? (
            <p className="text-base" style={{ color: "var(--hg-ink-muted)" }}>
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
              className="min-w-0 flex-1 border px-3.5 py-2.5 text-sm"
              style={{
                backgroundColor: "var(--hg-surface)",
                borderColor: "var(--hg-border)",
                borderRadius: "var(--hg-button-radius)",
                color: "var(--hg-ink)",
              }}
            />
            <button
              type="submit"
              className="px-5 py-2.5 text-sm font-semibold"
              style={{
                backgroundColor: "var(--hg-accent)",
                color: "var(--hg-accent-fg)",
                borderRadius: "var(--hg-button-radius)",
              }}
            >
              {copy.catalog.searchButton}
            </button>
          </form>

          <div className="pt-1">
            <Link
              href="/catalog"
              className="inline-block text-sm font-semibold underline"
              style={{ color: "var(--hg-ink)" }}
            >
              {copy.home.browseCatalog} →
            </Link>
          </div>
        </div>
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
              className="text-xs font-semibold underline"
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
                className="border px-3.5 py-1.5 text-sm font-medium transition-opacity hover:opacity-80"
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
            className="text-sm font-semibold underline"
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
