import Link from "next/link";
import { Suspense } from "react";
import { searchActiveStorefrontCatalog, withTenant } from "@haatghor/db";
import {
  catalogSearchQuerySchema,
  pickLocalizedText,
  STOREFRONT_COPY,
} from "@haatghor/shared";
import { getPublicMediaUrl } from "@haatghor/storage";
import { STOREFRONT_THEME_TOKENS } from "@haatghor/ui";
import { getStorefrontCatalogCached } from "@/lib/storefront-cache";
import { requireActiveStorefrontContext } from "@/lib/storefront-context";
import {
  CatalogGrid,
  type StorefrontGridCardItem,
} from "../_components/catalog-grid";

async function CatalogContent({
  params,
  searchParams,
}: {
  params: Promise<{ tenantId: string; localePref: string }>;
  searchParams: Promise<{ q?: string; category?: string }>;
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
    displayProducts = catalog.products;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <h1
          className={`text-2xl sm:text-3xl ${tokens.headingClass}`}
          style={{
            color: "var(--hg-ink)",
            fontFamily: "var(--hg-font-display)",
          }}
        >
          {copy.catalog.title}
        </h1>

        <form action="/catalog" method="GET" className="flex w-full gap-2 sm:w-auto sm:min-w-[20rem]">
          {activeCategory ? (
            <input type="hidden" name="category" value={activeCategory} />
          ) : null}
          <input
            type="search"
            name="q"
            defaultValue={q}
            maxLength={100}
            data-testid="catalog-search-input"
            placeholder={copy.catalog.searchPlaceholder}
            className="min-w-0 flex-1 border px-3 py-2 text-sm"
            style={{
              backgroundColor: "var(--hg-surface)",
              borderColor: "var(--hg-border)",
              borderRadius: "var(--hg-button-radius)",
            }}
          />
          <button
            type="submit"
            data-testid="catalog-search-submit"
            className="px-4 py-2 text-sm font-semibold"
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

      {/* Category Filter Chips */}
      <div className="flex flex-wrap gap-2">
        <Link
          href={q ? `/catalog?q=${encodeURIComponent(q)}` : "/catalog"}
          className="border px-3 py-1.5 text-xs font-semibold"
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
          const href = q
            ? `/catalog?category=${category.slug}&q=${encodeURIComponent(q)}`
            : `/catalog?category=${category.slug}`;
          return (
            <Link
              key={category.id}
              href={href}
              className="border px-3 py-1.5 text-xs font-semibold"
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
  searchParams: Promise<{ q?: string; category?: string }>;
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
