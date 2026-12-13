import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { z } from "zod";
import { searchActiveStorefrontCatalog, withTenant } from "@haatghor/db";
import {
  catalogSearchQuerySchema,
  pickLocalizedText,
  STOREFRONT_COPY,
} from "@haatghor/shared";
import { getPublicMediaUrl } from "@haatghor/storage";
import { STOREFRONT_THEME_TOKENS } from "@haatghor/ui";
import { getStorefrontCatalogCached } from "@/lib/storefront-cache";
import {
  requireActiveStorefrontContext,
  resolveCachedStorefrontShell,
} from "@/lib/storefront-context";
import {
  CatalogGrid,
  type StorefrontGridCardItem,
} from "../_components/catalog-grid";

const catalogSortSchema = z
  .enum(["featured", "price_asc", "price_desc"])
  .optional()
  .default("featured");

type CatalogSort = z.infer<typeof catalogSortSchema>;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tenantId: string; localePref: string }>;
}): Promise<Metadata> {
  const { tenantId, localePref } = await params;
  const ctx = await resolveCachedStorefrontShell(tenantId, localePref);
  const copy = STOREFRONT_COPY[ctx.effectiveLocale];
  return {
    title: { absolute: `${copy.nav.catalog} | ${ctx.profile.displayName}` },
  };
}

function buildCatalogHref(options: {
  q?: string | undefined;
  category?: string | undefined;
  sort?: CatalogSort | undefined;
}): string {
  const sp = new URLSearchParams();
  if (options.q) {
    sp.set("q", options.q);
  }
  if (options.category) {
    sp.set("category", options.category);
  }
  if (options.sort && options.sort !== "featured") {
    sp.set("sort", options.sort);
  }
  const qs = sp.toString();
  return qs ? `/catalog?${qs}` : "/catalog";
}

async function CatalogContent({
  params,
  searchParams,
}: {
  params: Promise<{ tenantId: string; localePref: string }>;
  searchParams: Promise<{ q?: string; category?: string; sort?: string }>;
}) {
  const { tenantId, localePref } = await params;
  const rawSearch = await searchParams;
  const ctx = await requireActiveStorefrontContext(tenantId, localePref);
  const copy = STOREFRONT_COPY[ctx.effectiveLocale];
  const tokens = STOREFRONT_THEME_TOKENS[ctx.themePreset];

  const parsedQuery = catalogSearchQuerySchema.safeParse({
    q: typeof rawSearch.q === "string" ? rawSearch.q : "",
    category:
      typeof rawSearch.category === "string" && rawSearch.category.trim() !== ""
        ? rawSearch.category
        : undefined,
  });

  const q = parsedQuery.success ? parsedQuery.data.q : "";
  const activeCategory = parsedQuery.success
    ? parsedQuery.data.category
    : undefined;
  const parsedSort = catalogSortSchema.safeParse(rawSearch.sort);
  const sort: CatalogSort = parsedSort.success ? parsedSort.data : "featured";

  const catalog = await getStorefrontCatalogCached(ctx.tenantId);

  let displayProducts: StorefrontGridCardItem[];
  if (q.length > 0) {
    const searchHits = await withTenant(ctx.tenantId, (tx) =>
      searchActiveStorefrontCatalog(tx, ctx.tenantId, {
        query: q,
        categorySlug: activeCategory,
        limit: 24,
      }),
    );
    displayProducts = searchHits.map((hit) => ({
      id: hit.id,
      slug: hit.slug,
      titleEn: hit.titleEn,
      titleBn: hit.titleBn,
      categoryNameEn: hit.categoryNameEn,
      categoryNameBn: hit.categoryNameBn,
      primaryImageUrl: getPublicMediaUrl(hit.primaryImageKey),
      primaryImageAlt: hit.primaryImageAlt,
      minPricePaisa: hit.minPricePaisa,
      maxPricePaisa: hit.maxPricePaisa,
      compareAtPaisa: hit.compareAtPaisa,
      swatchHexes: hit.swatchHexes,
      hasVolumeBundle: hit.hasVolumeBundle,
    }));
  } else if (activeCategory) {
    displayProducts = catalog.products.filter(
      (product) => product.categorySlug === activeCategory,
    );
  } else {
    displayProducts = [...catalog.products];
  }

  if (sort === "price_asc") {
    displayProducts = [...displayProducts].sort(
      (a, b) => (a.minPricePaisa ?? 0) - (b.minPricePaisa ?? 0),
    );
  } else if (sort === "price_desc") {
    displayProducts = [...displayProducts].sort(
      (a, b) => (b.minPricePaisa ?? 0) - (a.minPricePaisa ?? 0),
    );
  }

  const hasActiveFilters = Boolean(q || activeCategory || sort !== "featured");

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1
            className={`text-2xl sm:text-3xl ${tokens.headingClass}`}
            style={{
              color: "var(--hg-ink)",
              fontFamily: "var(--hg-font-display)",
            }}
          >
            {copy.catalog.title}
          </h1>
          <p className="mt-1 text-xs font-medium" style={{ color: "var(--hg-ink-muted)" }}>
            {String(displayProducts.length)}{" "}
            {ctx.effectiveLocale === "bn"
              ? "টি পণ্য পাওয়া গেছে"
              : displayProducts.length === 1
                ? "product"
                : "products"}
          </p>
        </div>

        <form
          action="/catalog"
          method="GET"
          className="flex w-full gap-2 sm:w-auto sm:min-w-[23rem] md:min-w-[26rem]"
        >
          {activeCategory ? (
            <input type="hidden" name="category" value={activeCategory} />
          ) : null}
          {sort !== "featured" ? (
            <input type="hidden" name="sort" value={sort} />
          ) : null}
          <input
            type="search"
            name="q"
            defaultValue={q}
            maxLength={100}
            data-testid="catalog-search-input"
            placeholder={copy.catalog.searchPlaceholder}
            className="min-h-[40px] min-w-0 flex-1 border px-3 py-2 text-sm"
            style={{
              backgroundColor: "var(--hg-surface)",
              borderColor: "var(--hg-border)",
              borderRadius: "var(--hg-button-radius)",
            }}
          />
          <button
            type="submit"
            data-testid="catalog-search-submit"
            className="inline-flex min-h-[40px] items-center px-4 py-2 text-sm font-semibold transition-opacity hover:opacity-90"
            style={{
              backgroundColor: "var(--hg-accent)",
              color: "var(--hg-accent-fg)",
              borderRadius: "var(--hg-button-radius)",
            }}
          >
            {copy.catalog.searchButton}
          </button>
        </form>
      </div>

      {/* Category Filter Chips + Sort Links */}
      <div className="flex flex-col justify-between gap-3 border-b pb-4 sm:flex-row sm:items-center" style={{ borderColor: "var(--hg-border)" }}>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={buildCatalogHref({ q, sort })}
            className="inline-flex min-h-[40px] items-center border px-3.5 py-2 text-xs font-semibold"
            style={
              !activeCategory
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
            {copy.catalog.allCategories}
          </Link>
          {catalog.categories.map((category) => {
            const isSelected = activeCategory === category.slug;
            return (
              <Link
                key={category.id}
                href={buildCatalogHref({ q, category: category.slug, sort })}
                className="inline-flex min-h-[40px] items-center border px-3.5 py-2 text-xs font-semibold"
                style={
                  isSelected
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
                {pickLocalizedText(
                  ctx.effectiveLocale,
                  category.nameEn,
                  category.nameBn,
                )}
              </Link>
            );
          })}
          {hasActiveFilters ? (
            <Link
              href="/catalog"
              className="inline-flex min-h-[40px] items-center px-2.5 py-1.5 text-xs font-medium underline"
              style={{ color: "var(--hg-ink-muted)" }}
            >
              {ctx.effectiveLocale === "bn" ? "ফিল্টার মুছুন" : "Clear filters"}
            </Link>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span style={{ color: "var(--hg-ink-muted)" }}>
            {ctx.effectiveLocale === "bn" ? "সাজান:" : "Sort:"}
          </span>
          {(
            [
              {
                key: "featured",
                label: ctx.effectiveLocale === "bn" ? "জনপ্রিয়" : "Featured",
              },
              {
                key: "price_asc",
                label:
                  ctx.effectiveLocale === "bn" ? "কম দাম" : "Price: Low-High",
              },
              {
                key: "price_desc",
                label:
                  ctx.effectiveLocale === "bn" ? "বেশি দাম" : "Price: High-Low",
              },
            ] as const
          ).map((opt) => (
            <Link
              key={opt.key}
              href={buildCatalogHref({
                q,
                category: activeCategory,
                sort: opt.key,
              })}
              className="inline-flex min-h-[40px] items-center border px-3 py-1.5 font-medium"
              style={
                sort === opt.key
                  ? {
                      backgroundColor: "var(--hg-surface-muted)",
                      borderColor: "var(--hg-accent)",
                      borderRadius: "var(--hg-button-radius)",
                      color: "var(--hg-ink)",
                    }
                  : {
                      backgroundColor: "var(--hg-surface)",
                      borderColor: "var(--hg-border)",
                      borderRadius: "var(--hg-button-radius)",
                      color: "var(--hg-ink-muted)",
                    }
              }
            >
              {opt.label}
            </Link>
          ))}
        </div>
      </div>

      <CatalogGrid
        products={displayProducts}
        locale={ctx.effectiveLocale}
        headingClass={tokens.headingClass}
      />
    </div>
  );
}

export default function StorefrontCatalogPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantId: string; localePref: string }>;
  searchParams: Promise<{ q?: string; category?: string; sort?: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <div className="h-10 w-64 animate-pulse rounded bg-black/5" />
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="aspect-[4/5] animate-pulse rounded-lg bg-black/5" />
            <div className="aspect-[4/5] animate-pulse rounded-lg bg-black/5" />
          </div>
        </div>
      }
    >
      <CatalogContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
