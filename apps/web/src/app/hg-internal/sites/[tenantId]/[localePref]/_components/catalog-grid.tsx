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
        className="border p-8 text-center text-sm"
        style={{
          backgroundColor: "var(--hg-surface-muted)",
          borderColor: "var(--hg-border)",
          borderRadius: "var(--hg-card-radius)",
          color: "var(--hg-ink-muted)",
        }}
      >
        {copy.catalog.noResults}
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
          product.swatchHexes[0] ?? "var(--hg-surface-muted)";
        const monogram = title.trim().charAt(0).toUpperCase() || "P";

        return (
          <Link
            key={product.id}
            href={`/products/${product.slug}`}
            className="group flex flex-col overflow-hidden border transition-shadow hover:shadow-md focus:outline-none focus-visible:ring-2"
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
                  className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                />
              ) : (
                <div
                  className="flex h-full w-full flex-col items-center justify-center gap-2 p-4"
                  style={{ backgroundColor: "var(--hg-surface-muted)" }}
                >
                  <span
                    className="inline-flex h-14 w-14 items-center justify-center rounded-full border text-xl font-bold shadow-xs"
                    style={{
                      backgroundColor: placeholderTint,
                      borderColor: "var(--hg-border)",
                      color: "var(--hg-ink)",
                    }}
                  >
                    {monogram}
                  </span>
                </div>
              )}

              {product.hasVolumeBundle ? (
                <span
                  className="absolute top-2 left-2 px-2 py-0.5 text-[11px] font-semibold"
                  style={{
                    backgroundColor: "var(--hg-accent)",
                    color: "var(--hg-accent-fg)",
                    borderRadius: "var(--hg-button-radius)",
                  }}
                >
                  {copy.catalog.bundleBadge}
                </span>
              ) : null}
            </div>

            <div className="flex flex-1 flex-col justify-between gap-2 p-3">
              <div className="space-y-1">
                <p
                  className="text-[11px] uppercase"
                  style={{ color: "var(--hg-ink-muted)" }}
                >
                  {categoryName}
                </p>
                <h3
                  className={`line-clamp-2 text-sm sm:text-base ${headingClass}`}
                  style={{ color: "var(--hg-ink)" }}
                >
                  {title}
                </h3>
              </div>

              <div className="space-y-1.5">
                {product.swatchHexes.length > 0 ? (
                  <div className="flex items-center gap-1.5">
                    {product.swatchHexes.slice(0, 5).map((hex) => (
                      <span
                        key={hex}
                        aria-hidden="true"
                        className="h-3.5 w-3.5 rounded-full border"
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
