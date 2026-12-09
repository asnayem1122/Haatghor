import "server-only";
import { and, asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import type {
  DiscountType,
  MfsAccountType,
  MfsProvider,
  ShipmentStatus,
} from "@haatghor/shared";
import type { DbTx } from "../client";
import {
  categories,
  orderItems,
  orders,
  productMedia,
  products,
  productVariants,
  shipments,
  tenantPaymentConfigs,
  volumeBundles,
  type Order,
  type OrderItem,
  type VariantOptionsJson,
} from "../schema/index";
import { hasActiveTenantGatewayConfig } from "./payments";

const uuidSchema = z.string().uuid();

export interface StorefrontCategorySummary {
  id: string;
  slug: string;
  nameEn: string;
  nameBn: string | null;
  sortOrder: number;
}

export interface StorefrontProductCard {
  id: string;
  categoryId: string;
  categorySlug: string;
  categoryNameEn: string;
  categoryNameBn: string | null;
  slug: string;
  titleEn: string;
  titleBn: string | null;
  primaryImageKey: string | null;
  primaryImageAlt: string;
  minPricePaisa: number | null;
  maxPricePaisa: number | null;
  compareAtPaisa: number | null;
  swatchHexes: string[];
  variantCount: number;
  hasVolumeBundle: boolean;
  updatedAt: Date;
}

export interface StorefrontCatalogSummary {
  categories: StorefrontCategorySummary[];
  products: StorefrontProductCard[];
}

export interface StorefrontProductDetail {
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
    storageKey: string;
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

export interface OrderReceiptRecord {
  order: Order;
  items: OrderItem[];
  trackingCode: string | null;
  shipmentStatus: ShipmentStatus | null;
}

export interface PublicTenantPaymentConfig {
  provider: MfsProvider;
  accountNumber: string;
  accountType: MfsAccountType;
  instructionsEn: string;
  instructionsBn: string;
}

interface SearchProjectionRow {
  [key: string]: unknown;
  id: string;
  category_id: string;
  category_slug: string;
  category_name_en: string;
  category_name_bn: string | null;
  slug: string;
  title_en: string;
  title_bn: string | null;
  primary_image_key: string | null;
  primary_image_alt: string | null;
  min_price_paisa: number | null;
  max_price_paisa: number | null;
  compare_at_paisa: number | null;
  swatch_hexes: string[] | null;
  variant_count: number | null;
  has_volume_bundle: boolean;
  updated_at: Date | string;
}

/**
 * Fetches slim active categories + product summary cards for cached storefront
 * views, strictly omitting product descriptions, secondary media, and `stockQty`.
 */
export async function listActiveStorefrontCatalog(
  tx: DbTx,
  tenantId: string,
): Promise<StorefrontCatalogSummary> {
  const validTenantId = uuidSchema.parse(tenantId);

  const categoryRows = await tx
    .select({
      id: categories.id,
      slug: categories.slug,
      nameEn: categories.nameEn,
      nameBn: categories.nameBn,
      sortOrder: categories.sortOrder,
    })
    .from(categories)
    .where(eq(categories.tenantId, validTenantId))
    .orderBy(asc(categories.sortOrder), asc(categories.nameEn));

  const productRows = await tx
    .select({
      id: products.id,
      categoryId: products.categoryId,
      categorySlug: categories.slug,
      categoryNameEn: categories.nameEn,
      categoryNameBn: categories.nameBn,
      slug: products.slug,
      titleEn: products.titleEn,
      titleBn: products.titleBn,
      updatedAt: products.updatedAt,
    })
    .from(products)
    .innerJoin(
      categories,
      and(
        eq(categories.tenantId, products.tenantId),
        eq(categories.id, products.categoryId),
      ),
    )
    .where(
      and(eq(products.tenantId, validTenantId), eq(products.status, "active")),
    )
    .orderBy(asc(categories.sortOrder), asc(products.titleEn));

  if (productRows.length === 0) {
    return {
      categories: categoryRows,
      products: [],
    };
  }

  const productIds = productRows.map((p) => p.id);

  const variantRows = await tx
    .select({
      productId: productVariants.productId,
      pricePaisa: productVariants.pricePaisa,
      compareAtPaisa: productVariants.compareAtPaisa,
      optionsJson: productVariants.optionsJson,
    })
    .from(productVariants)
    .where(
      and(
        eq(productVariants.tenantId, validTenantId),
        inArray(productVariants.productId, productIds),
      ),
    )
    .orderBy(asc(productVariants.pricePaisa), asc(productVariants.createdAt));

  const mediaRows = await tx
    .select({
      productId: productMedia.productId,
      storageKey: productMedia.storageKey,
      altText: productMedia.altText,
    })
    .from(productMedia)
    .where(
      and(
        eq(productMedia.tenantId, validTenantId),
        inArray(productMedia.productId, productIds),
      ),
    )
    .orderBy(asc(productMedia.sortOrder), asc(productMedia.createdAt));

  const bundleRows = await tx
    .select({
      productId: volumeBundles.productId,
    })
    .from(volumeBundles)
    .where(
      and(
        eq(volumeBundles.tenantId, validTenantId),
        inArray(volumeBundles.productId, productIds),
      ),
    );

  const variantAggMap = new Map<
    string,
    {
      minPricePaisa: number;
      maxPricePaisa: number;
      compareAtPaisa: number | null;
      swatches: Set<string>;
      count: number;
    }
  >();

  for (const variant of variantRows) {
    const existing = variantAggMap.get(variant.productId);
    const colorHex = variant.optionsJson.color_hex?.trim();
    if (!existing) {
      const swatches = new Set<string>();
      if (colorHex) {
        swatches.add(colorHex);
      }
      variantAggMap.set(variant.productId, {
        minPricePaisa: variant.pricePaisa,
        maxPricePaisa: variant.pricePaisa,
        compareAtPaisa: variant.compareAtPaisa,
        swatches,
        count: 1,
      });
    } else {
      if (variant.pricePaisa < existing.minPricePaisa) {
        existing.minPricePaisa = variant.pricePaisa;
        existing.compareAtPaisa = variant.compareAtPaisa;
      }
      if (variant.pricePaisa > existing.maxPricePaisa) {
        existing.maxPricePaisa = variant.pricePaisa;
      }
      if (colorHex) {
        existing.swatches.add(colorHex);
      }
      existing.count += 1;
    }
  }

  const primaryMediaMap = new Map<
    string,
    { storageKey: string; altText: string }
  >();
  for (const media of mediaRows) {
    if (!primaryMediaMap.has(media.productId)) {
      primaryMediaMap.set(media.productId, {
        storageKey: media.storageKey,
        altText: media.altText,
      });
    }
  }

  const bundleProductSet = new Set(bundleRows.map((b) => b.productId));

  const cards: StorefrontProductCard[] = productRows.map((product) => {
    const varAgg = variantAggMap.get(product.id);
    const media = primaryMediaMap.get(product.id);
    return {
      id: product.id,
      categoryId: product.categoryId,
      categorySlug: product.categorySlug,
      categoryNameEn: product.categoryNameEn,
      categoryNameBn: product.categoryNameBn,
      slug: product.slug,
      titleEn: product.titleEn,
      titleBn: product.titleBn,
      primaryImageKey: media?.storageKey ?? null,
      primaryImageAlt: media?.altText ?? "",
      minPricePaisa: varAgg ? varAgg.minPricePaisa : null,
      maxPricePaisa: varAgg ? varAgg.maxPricePaisa : null,
      compareAtPaisa: varAgg ? varAgg.compareAtPaisa : null,
      swatchHexes: varAgg ? Array.from(varAgg.swatches) : [],
      variantCount: varAgg ? varAgg.count : 0,
      hasVolumeBundle: bundleProductSet.has(product.id),
      updatedAt: product.updatedAt,
    };
  });

  return {
    categories: categoryRows,
    products: cards,
  };
}

/**
 * Single-query storefront search projection supporting both `< 2`-char browse/filter
 * and `pg_trgm` + `tsvector` typo-tolerant Bangla/English search with optional `categorySlug`.
 */
export async function searchActiveStorefrontCatalog(
  tx: DbTx,
  tenantId: string,
  options: {
    query?: string | undefined;
    categorySlug?: string | undefined;
    limit?: number | undefined;
  } = {},
): Promise<StorefrontProductCard[]> {
  const validTenantId = uuidSchema.parse(tenantId);
  const trimmedQuery = (options.query ?? "").trim().slice(0, 100);
  const normalizedCategorySlug = options.categorySlug?.trim().toLowerCase();
  const limit = Math.min(Math.max(options.limit ?? 24, 1), 100);

  const isTrgmSearch = trimmedQuery.length >= 2;
  if (isTrgmSearch) {
    await tx.execute(
      sql`SELECT set_config('pg_trgm.word_similarity_threshold', '0.35', true)`,
    );
  }

  const categoryFilter = normalizedCategorySlug
    ? sql`AND c.slug = ${normalizedCategorySlug}`
    : sql``;

  const searchFilter = isTrgmSearch
    ? sql`AND (
        ${trimmedQuery} <% p.search_text
        OR p.search_vector @@ websearch_to_tsquery('simple', ${trimmedQuery})
      )`
    : sql``;

  const orderClause = isTrgmSearch
    ? sql`ORDER BY (
        ts_rank(p.search_vector, websearch_to_tsquery('simple', ${trimmedQuery})) +
        word_similarity(${trimmedQuery}, p.search_text)
      ) DESC, p.updated_at DESC`
    : sql`ORDER BY p.updated_at DESC, p.title_en ASC`;

  const result = await tx.execute<SearchProjectionRow>(sql`
    SELECT
      p.id,
      p.category_id,
      c.slug AS category_slug,
      c.name_en AS category_name_en,
      c.name_bn AS category_name_bn,
      p.slug,
      p.title_en,
      p.title_bn,
      primary_media.storage_key AS primary_image_key,
      primary_media.alt_text AS primary_image_alt,
      var_agg.min_price_paisa,
      var_agg.max_price_paisa,
      var_agg.compare_at_paisa,
      var_agg.swatch_hexes,
      var_agg.variant_count,
      EXISTS (
        SELECT 1
        FROM volume_bundles vb
        WHERE vb.tenant_id = p.tenant_id AND vb.product_id = p.id
      ) AS has_volume_bundle,
      p.updated_at
    FROM products p
    INNER JOIN categories c
      ON c.tenant_id = p.tenant_id
     AND c.id = p.category_id
    LEFT JOIN LATERAL (
      SELECT pm.storage_key, pm.alt_text
      FROM product_media pm
      WHERE pm.tenant_id = p.tenant_id AND pm.product_id = p.id
      ORDER BY pm.sort_order ASC, pm.created_at ASC
      LIMIT 1
    ) primary_media ON true
    LEFT JOIN LATERAL (
      SELECT
        MIN(pv.price_paisa)::int AS min_price_paisa,
        MAX(pv.price_paisa)::int AS max_price_paisa,
        (ARRAY_AGG(pv.compare_at_paisa ORDER BY pv.price_paisa ASC, pv.created_at ASC))[1]::int AS compare_at_paisa,
        COUNT(*)::int AS variant_count,
        COALESCE(
          ARRAY_AGG(DISTINCT pv.options_json->>'color_hex')
            FILTER (
              WHERE pv.options_json->>'color_hex' IS NOT NULL
                AND pv.options_json->>'color_hex' <> ''
            ),
          ARRAY[]::text[]
        ) AS swatch_hexes
      FROM product_variants pv
      WHERE pv.tenant_id = p.tenant_id AND pv.product_id = p.id
    ) var_agg ON true
    WHERE p.tenant_id = ${validTenantId}::uuid
      AND p.status = 'active'
      ${categoryFilter}
      ${searchFilter}
    ${orderClause}
    LIMIT ${limit}
  `);

  return result.rows.map((row) => ({
    id: row.id,
    categoryId: row.category_id,
    categorySlug: row.category_slug,
    categoryNameEn: row.category_name_en,
    categoryNameBn: row.category_name_bn,
    slug: row.slug,
    titleEn: row.title_en,
    titleBn: row.title_bn,
    primaryImageKey: row.primary_image_key,
    primaryImageAlt: row.primary_image_alt ?? "",
    minPricePaisa: row.min_price_paisa,
    maxPricePaisa: row.max_price_paisa,
    compareAtPaisa: row.compare_at_paisa,
    swatchHexes: Array.isArray(row.swatch_hexes) ? row.swatch_hexes : [],
    variantCount: row.variant_count ?? 0,
    hasVolumeBundle: row.has_volume_bundle,
    updatedAt:
      row.updated_at instanceof Date
        ? row.updated_at
        : new Date(row.updated_at),
  }));
}

/**
 * Fetches full active PDP metadata, variants, media, and volume bundles for
 * cached rendering, strictly omitting `stockQty` (`DEC-ARCH-07`).
 */
export async function getActiveStorefrontProductBySlug(
  tx: DbTx,
  tenantId: string,
  slug: string,
): Promise<StorefrontProductDetail | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const normalizedSlug = slug.trim().toLowerCase();
  if (!normalizedSlug) {
    return null;
  }

  const productRows = await tx
    .select({
      id: products.id,
      categoryId: products.categoryId,
      categorySlug: categories.slug,
      categoryNameEn: categories.nameEn,
      categoryNameBn: categories.nameBn,
      slug: products.slug,
      titleEn: products.titleEn,
      titleBn: products.titleBn,
      descriptionEn: products.descriptionEn,
      descriptionBn: products.descriptionBn,
    })
    .from(products)
    .innerJoin(
      categories,
      and(
        eq(categories.tenantId, products.tenantId),
        eq(categories.id, products.categoryId),
      ),
    )
    .where(
      and(
        eq(products.tenantId, validTenantId),
        eq(products.slug, normalizedSlug),
        eq(products.status, "active"),
      ),
    )
    .limit(1);

  const product = productRows[0];
  if (!product) {
    return null;
  }

  const variantRows = await tx
    .select({
      id: productVariants.id,
      sku: productVariants.sku,
      title: productVariants.title,
      optionsJson: productVariants.optionsJson,
      pricePaisa: productVariants.pricePaisa,
      compareAtPaisa: productVariants.compareAtPaisa,
    })
    .from(productVariants)
    .where(
      and(
        eq(productVariants.tenantId, validTenantId),
        eq(productVariants.productId, product.id),
      ),
    )
    .orderBy(asc(productVariants.createdAt));

  const mediaRows = await tx
    .select({
      id: productMedia.id,
      variantId: productMedia.variantId,
      storageKey: productMedia.storageKey,
      altText: productMedia.altText,
      sortOrder: productMedia.sortOrder,
    })
    .from(productMedia)
    .where(
      and(
        eq(productMedia.tenantId, validTenantId),
        eq(productMedia.productId, product.id),
      ),
    )
    .orderBy(asc(productMedia.sortOrder), asc(productMedia.createdAt));

  const bundleRows = await tx
    .select({
      id: volumeBundles.id,
      minQty: volumeBundles.minQty,
      discountType: volumeBundles.discountType,
      discountValue: volumeBundles.discountValue,
    })
    .from(volumeBundles)
    .where(
      and(
        eq(volumeBundles.tenantId, validTenantId),
        eq(volumeBundles.productId, product.id),
      ),
    )
    .orderBy(asc(volumeBundles.minQty));

  return {
    product,
    variants: variantRows,
    media: mediaRows,
    volumeBundles: bundleRows.map((bundle) => ({
      ...bundle,
      discountType: bundle.discountType as DiscountType,
    })),
  };
}

/**
 * Uncached live `stock_qty` map by `variantId` for an active product's PDP stock badge.
 */
export async function getLiveProductVariantStock(
  tx: DbTx,
  tenantId: string,
  productId: string,
): Promise<Record<string, number>> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validProductId = uuidSchema.parse(productId);

  const rows = await tx
    .select({
      variantId: productVariants.id,
      stockQty: productVariants.stockQty,
    })
    .from(productVariants)
    .innerJoin(
      products,
      and(
        eq(products.tenantId, productVariants.tenantId),
        eq(products.id, productVariants.productId),
      ),
    )
    .where(
      and(
        eq(productVariants.tenantId, validTenantId),
        eq(productVariants.productId, validProductId),
        eq(products.status, "active"),
      ),
    );

  const stockMap: Record<string, number> = {};
  for (const row of rows) {
    stockMap[row.variantId] = row.stockQty;
  }
  return stockMap;
}

/**
 * Fetches an order receipt + line items by `(tenantId, orderNumber)` so the
 * storefront page can enforce constant-time `verifyReceiptToken()` checks.
 */
export async function getOrderReceiptByNumber(
  tx: DbTx,
  tenantId: string,
  orderNumber: string,
): Promise<OrderReceiptRecord | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const normalizedOrderNumber = orderNumber.trim().toUpperCase();
  if (!normalizedOrderNumber) {
    return null;
  }

  const orderRows = await tx
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.tenantId, validTenantId),
        eq(orders.orderNumber, normalizedOrderNumber),
      ),
    )
    .limit(1);

  const order = orderRows[0];
  if (!order) {
    return null;
  }

  const items = await tx
    .select()
    .from(orderItems)
    .where(
      and(
        eq(orderItems.tenantId, validTenantId),
        eq(orderItems.orderId, order.id),
      ),
    )
    .orderBy(asc(orderItems.createdAt), asc(orderItems.id));

  const [latestShipment] = await tx
    .select({
      trackingCode: shipments.trackingCode,
      status: shipments.status,
    })
    .from(shipments)
    .where(
      and(
        eq(shipments.tenantId, validTenantId),
        eq(shipments.orderId, order.id),
        notInArray(shipments.status, ["cancelled", "dispatch_failed"]),
      ),
    )
    .orderBy(desc(shipments.createdAt))
    .limit(1);

  return {
    order,
    items,
    trackingCode: latestShipment?.trackingCode ?? null,
    shipmentStatus: (latestShipment?.status as ShipmentStatus | undefined) ?? null,
  };
}

/**
 * Returns active Manual MFS receiver configs safe for public storefront `/checkout` rendering.
 */
export async function listPublicTenantPaymentConfigs(
  tx: DbTx,
  tenantId: string,
): Promise<PublicTenantPaymentConfig[]> {
  const validTenantId = uuidSchema.parse(tenantId);
  const rows = await tx
    .select({
      provider: tenantPaymentConfigs.provider,
      accountNumber: tenantPaymentConfigs.accountNumber,
      accountType: tenantPaymentConfigs.accountType,
      instructionsEn: tenantPaymentConfigs.instructionsEn,
      instructionsBn: tenantPaymentConfigs.instructionsBn,
    })
    .from(tenantPaymentConfigs)
    .where(
      and(
        eq(tenantPaymentConfigs.tenantId, validTenantId),
        eq(tenantPaymentConfigs.isActive, true),
      ),
    )
    .orderBy(asc(tenantPaymentConfigs.provider));

  return rows.map((row) => ({
    provider: row.provider as MfsProvider,
    accountNumber: row.accountNumber,
    accountType: row.accountType as MfsAccountType,
    instructionsEn: row.instructionsEn,
    instructionsBn: row.instructionsBn,
  }));
}

export interface StorefrontPaymentOptions {
  mfsConfigs: PublicTenantPaymentConfig[];
  sslcommerzEnabled: boolean;
}

/**
 * Returns public Manual MFS receiver instructions and SSLCommerz availability
 * flag (never returning gateway credentials or secrets) for storefront `/checkout`.
 */
export async function getStorefrontPaymentOptions(
  tx: DbTx,
  tenantId: string,
): Promise<StorefrontPaymentOptions> {
  const validTenantId = uuidSchema.parse(tenantId);
  const mfsConfigs = await listPublicTenantPaymentConfigs(tx, validTenantId);
  const sslcommerzEnabled = await hasActiveTenantGatewayConfig(
    tx,
    validTenantId,
    "sslcommerz",
  );

  return {
    mfsConfigs,
    sslcommerzEnabled,
  };
}

export { hasActiveTenantGatewayConfig };
