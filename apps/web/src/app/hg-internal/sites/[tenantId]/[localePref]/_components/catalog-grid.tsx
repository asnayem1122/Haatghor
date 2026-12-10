import Image from "next/image";
import Link from "next/link";
import {
  formatBdtFromPaisa,
  pickLocalizedText,
  STOREFRONT_COPY,
  type StoreLocale,
} from "@haatghor/shared";

export interface StorefrontGridCardItem {
  id: string;
  slug: string;
  titleEn: string;
  titleBn: string | null;
  categoryNameEn: string;
  categoryNameBn: string | null;
  primaryImageUrl: string | null;
  primaryImageAlt: string;
  minPricePaisa: number | null;
  maxPricePaisa: number | null;
  compareAtPaisa: number | null;
  swatchHexes: string[];
  hasVolumeBundle: boolean;
}

export function CatalogGrid({
  products,
  locale,
  headingClass,
}: {
  products: readonly StorefrontGridCardItem[];
  locale: StoreLocale;
  headingClass: string;
}) {
  const copy = STOREFRONT_COPY[locale];

  if (products.length === 0) {
    return (
      <div
        className="border p-10 text-center"
        style={{
          backgroundColor: "var(--hg-surface-muted)",
          borderColor: "var(--hg-border)",
          borderRadius: "var(--hg-card-radius)",
          color: "var(--hg-ink-muted)",
        }}
      >
        <p className="text-sm font-medium">{copy.catalog.noResults}</p>
        <Link
          href="/catalog"
          className="mt-3 inline-block text-xs font-semibold underline"
          style={{ color: "var(--hg-ink)" }}
        >
          {copy.catalog.allCategories} →
        </Link>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {products.map((product, index) => {
        const title = pickLocalizedText(locale, product.titleEn, product.titleBn);
        const categoryName = pickLocalizedText(
          locale,
          product.categoryNameEn,
          product.categoryNameBn,
        );
        const placeholderTint =
          product.swatchHexes[0] ?? "var(--hg-accent)";
        const monogram = title.trim().charAt(0).toUpperCase() || "P";

        const discountPercent =
          product.minPricePaisa !== null &&
          product.compareAtPaisa !== null &&
          product.compareAtPaisa > product.minPricePaisa
            ? Math.round(
                ((product.compareAtPaisa - product.minPricePaisa) /
                  product.compareAtPaisa) *
                  100,
              )
            : null;

        return (
          <Link
            key={product.id}
            href={`/products/${product.slug}`}
            className="group flex flex-col overflow-hidden border transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md focus:outline-none focus-visible:ring-2"
            style={{
              backgroundColor: "var(--hg-surface)",
              borderColor: "var(--hg-border)",
              borderRadius: "var(--hg-card-radius)",
            }}
          >
            <div
              className="relative aspect-[4/5] w-full overflow-hidden"
              style={{ backgroundColor: "var(--hg-surface-muted)" }}
            >
              {product.primaryImageUrl ? (
                <Image
                  src={product.primaryImageUrl}
                  alt={product.primaryImageAlt || title}
                  fill
                  unoptimized
                  sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
                  preload={index < 2}
                  fetchPriority={index < 2 ? "high" : "auto"}
                  loading={index < 2 ? "eager" : "lazy"}
                  className="object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
              ) : (
                <div
                  className="relative flex h-full w-full flex-col items-center justify-center gap-3 overflow-hidden p-4"
                  style={{ backgroundColor: "var(--hg-surface-muted)" }}
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 100 100"
                    className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.08]"
                  >
                    <path
                      d="M50 10L90 50L50 90L10 50Z"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                    />
                    <circle
                      cx="50"
                      cy="50"
                      r="22"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1"
                    />
                  </svg>
                  <span
                    className="relative z-10 inline-flex h-16 w-16 items-center justify-center rounded-full border-2 text-xl font-bold shadow-xs transition-transform duration-300 group-hover:scale-105"
                    style={{
                      backgroundColor: placeholderTint,
                      borderColor: "var(--hg-surface)",
                      color: "var(--hg-surface)",
                    }}
                  >
                    {monogram}
                  </span>
                  <span
                    className="relative z-10 text-[10px] font-semibold uppercase tracking-widest"
                    style={{ color: "var(--hg-ink-muted)" }}
                  >
                    {categoryName}
                  </span>
                </div>
              )}

              {product.hasVolumeBundle ? (
                <span
                  className="absolute top-2.5 left-2.5 px-2 py-0.5 text-[11px] font-semibold shadow-xs"
                  style={{
                    backgroundColor: "var(--hg-accent)",
                    color: "var(--hg-accent-fg)",
                    borderRadius: "var(--hg-button-radius)",
                  }}
                >
                  {copy.catalog.bundleBadge}
                </span>
              ) : null}

              {discountPercent !== null && discountPercent > 0 ? (
                <span
                  className="absolute top-2.5 right-2.5 rounded-full px-2 py-0.5 text-[10px] font-bold shadow-xs"
                  style={{
                    backgroundColor: "var(--hg-ink)",
                    color: "var(--hg-surface)",
                  }}
                >
                  -{String(discountPercent)}%
                </span>
              ) : null}
            </div>

            <div className="flex flex-1 flex-col justify-between gap-2.5 p-3.5">
              <div className="space-y-1">
                <p
                  className="text-[11px] font-medium uppercase tracking-wider"
                  style={{ color: "var(--hg-ink-muted)" }}
                >
                  {categoryName}
                </p>
                <h3
                  className={`line-clamp-2 text-sm leading-snug sm:text-base ${headingClass}`}
                  style={{ color: "var(--hg-ink)" }}
                >
                  {title}
                </h3>
              </div>

              <div className="space-y-2">
                {product.swatchHexes.length > 0 ? (
                  <div className="flex items-center gap-1.5">
                    {product.swatchHexes.slice(0, 5).map((hex) => (
                      <span
                        key={hex}
                        aria-hidden="true"
                        className="h-3.5 w-3.5 rounded-full border shadow-2xs"
                        style={{
                          backgroundColor: hex,
                          borderColor: "var(--hg-border)",
                        }}
                      />
                    ))}
                  </div>
                ) : null}

                {product.minPricePaisa !== null ? (
                  <div className="flex flex-wrap items-baseline gap-2">
                    <span
                      className="text-sm font-bold tabular-nums sm:text-base"
                      style={{ color: "var(--hg-ink)" }}
                    >
                      {formatBdtFromPaisa(product.minPricePaisa, locale)}
                    </span>
                    {product.compareAtPaisa !== null &&
                    product.compareAtPaisa > product.minPricePaisa ? (
                      <span
                        className="text-xs line-through tabular-nums"
                        style={{ color: "var(--hg-ink-muted)" }}
                      >
                        {formatBdtFromPaisa(product.compareAtPaisa, locale)}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
