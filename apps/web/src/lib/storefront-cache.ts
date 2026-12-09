import { cacheLife, cacheTag } from "next/cache";
import {
  getActiveStorefrontProductBySlug,
  getStorefrontPaymentOptions,
  listActiveStorefrontCatalog,
  listDeliveryRules,
  withTenant,
  type VariantOptionsJson,
} from "@haatghor/db";
import type {
  DeliveryZone,
  DiscountType,
  MfsAccountType,
  MfsProvider,
} from "@haatghor/shared";
import { getPublicMediaUrl } from "@haatghor/storage";

export interface CachedStorefrontCategory {
  id: string;
  slug: string;
  nameEn: string;
  nameBn: string | null;
  sortOrder: number;
}

export interface CachedStorefrontProductCard {
  id: string;
  categoryId: string;
  categorySlug: string;
  categoryNameEn: string;
  categoryNameBn: string | null;
  slug: string;
  titleEn: string;
  titleBn: string | null;
  primaryImageUrl: string | null;
  primaryImageAlt: string;
  minPricePaisa: number | null;
  maxPricePaisa: number | null;
  compareAtPaisa: number | null;
  swatchHexes: string[];
  variantCount: number;
  hasVolumeBundle: boolean;
  updatedAt: string;
}

export interface CachedStorefrontCatalog {
  categories: CachedStorefrontCategory[];
  products: CachedStorefrontProductCard[];
}

export interface CachedStorefrontProductDetail {
  product: {
    id: string;
    categoryId: string;
    categorySlug: string;
    categoryNameEn: string;
    categoryNameBn: string | null;
    slug: string;
    titleEn: string;
    titleBn: string | null;
    descriptionEn: string;
    descriptionBn: string;
  };
  variants: Array<{
    id: string;
    sku: string;
    title: string;
    optionsJson: VariantOptionsJson;
    pricePaisa: number;
    compareAtPaisa: number | null;
  }>;
  media: Array<{
    id: string;
    variantId: string | null;
    publicUrl: string | null;
    altText: string;
    sortOrder: number;
  }>;
  volumeBundles: Array<{
    id: string;
    minQty: number;
    discountType: DiscountType;
    discountValue: number;
  }>;
}

export interface CachedStorefrontDeliveryRule {
  zone: DeliveryZone;
  feePaisa: number;
  freeShippingThresholdPaisa: number | null;
  updatedAt: string;
}

export interface CachedStorefrontPaymentConfig {
  provider: MfsProvider;
  accountNumber: string;
  accountType: MfsAccountType;
  instructionsEn: string;
  instructionsBn: string;
}

export async function getStorefrontCatalogCached(
  tenantId: string,
): Promise<CachedStorefrontCatalog> {
  "use cache";
  cacheLife("minutes");
  cacheTag(`tenant:${tenantId}:catalog`);

  const catalog = await withTenant(tenantId, (tx) =>
    listActiveStorefrontCatalog(tx, tenantId),
  );

  return {
    categories: catalog.categories,
    products: catalog.products.map((card) => ({
      id: card.id,
      categoryId: card.categoryId,
      categorySlug: card.categorySlug,
      categoryNameEn: card.categoryNameEn,
      categoryNameBn: card.categoryNameBn,
      slug: card.slug,
      titleEn: card.titleEn,
      titleBn: card.titleBn,
      primaryImageUrl: getPublicMediaUrl(card.primaryImageKey),
      primaryImageAlt: card.primaryImageAlt,
      minPricePaisa: card.minPricePaisa,
      maxPricePaisa: card.maxPricePaisa,
      compareAtPaisa: card.compareAtPaisa,
      swatchHexes: card.swatchHexes,
      variantCount: card.variantCount,
      hasVolumeBundle: card.hasVolumeBundle,
      updatedAt: card.updatedAt.toISOString(),
    })),
  };
}

export async function getStorefrontProductBySlugCached(
  tenantId: string,
  slug: string,
): Promise<CachedStorefrontProductDetail | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag(`tenant:${tenantId}:catalog`);

  const detail = await withTenant(tenantId, (tx) =>
    getActiveStorefrontProductBySlug(tx, tenantId, slug),
  );

  if (!detail) {
    return null;
  }

  return {
    product: detail.product,
    variants: detail.variants,
    media: detail.media.map((item) => ({
      id: item.id,
      variantId: item.variantId,
      publicUrl: getPublicMediaUrl(item.storageKey),
      altText: item.altText,
      sortOrder: item.sortOrder,
    })),
    volumeBundles: detail.volumeBundles,
  };
}

export async function getStorefrontDeliveryRulesCached(
  tenantId: string,
): Promise<CachedStorefrontDeliveryRule[]> {
  "use cache";
  cacheLife("minutes");
  cacheTag(`tenant:${tenantId}:delivery`);

  const rules = await withTenant(tenantId, (tx) =>
    listDeliveryRules(tx, tenantId),
  );

  return rules.map((rule) => ({
    zone: rule.zone as DeliveryZone,
    feePaisa: rule.feePaisa,
    freeShippingThresholdPaisa: rule.freeShippingThresholdPaisa,
    updatedAt: rule.updatedAt.toISOString(),
  }));
}

export interface CachedStorefrontPaymentOptions {
  mfsConfigs: CachedStorefrontPaymentConfig[];
  sslcommerzEnabled: boolean;
}

/**
 * Cached public Manual MFS payout instructions and SSLCommerz availability flag
 * for storefront `/checkout`. Scoped explicitly to `tenantId` with tag `tenant:<id>:payment`.
 */
export async function getStorefrontPaymentConfigsCached(
  tenantId: string,
): Promise<CachedStorefrontPaymentOptions> {
  "use cache";
  cacheLife("minutes");
  cacheTag(`tenant:${tenantId}:payment`);

  return withTenant(tenantId, (tx) =>
    getStorefrontPaymentOptions(tx, tenantId),
  );
}
