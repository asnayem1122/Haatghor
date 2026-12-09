import "server-only";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { DiscountType, ProductStatus } from "@haatghor/shared";
import type { DbTx } from "../client";
import {
  categories,
  coupons,
  productMedia,
  products,
  productVariants,
  volumeBundles,
  type Category,
  type Coupon,
  type Product,
  type ProductMedia,
  type ProductVariant,
  type VolumeBundle,
} from "../schema/index";

const uuidSchema = z.string().uuid();

// ---- Categories ----

export async function listCategories(
  tx: DbTx,
  tenantId: string,
): Promise<Category[]> {
  const validTenantId = uuidSchema.parse(tenantId);
  return tx
    .select()
    .from(categories)
    .where(eq(categories.tenantId, validTenantId))
    .orderBy(asc(categories.sortOrder), asc(categories.nameEn));
}

export async function createCategory(
  tx: DbTx,
  tenantId: string,
  input: {
    slug: string;
    nameEn: string;
    nameBn?: string | null;
    sortOrder?: number;
  },
): Promise<Category> {
  const validTenantId = uuidSchema.parse(tenantId);
  const [inserted] = await tx
    .insert(categories)
    .values({
      tenantId: validTenantId,
      slug: input.slug,
      nameEn: input.nameEn,
      nameBn: input.nameBn ?? null,
      sortOrder: input.sortOrder ?? 0,
    })
    .returning();

  if (!inserted) {
    throw new Error("Failed to create category.");
  }
  return inserted;
}

export async function updateCategory(
  tx: DbTx,
  tenantId: string,
  categoryId: string,
  input: {
    slug?: string | undefined;
    nameEn?: string | undefined;
    nameBn?: string | null | undefined;
    sortOrder?: number | undefined;
  },
): Promise<Category | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validCategoryId = uuidSchema.parse(categoryId);
  const [updated] = await tx
    .update(categories)
    .set({
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      ...(input.nameEn !== undefined ? { nameEn: input.nameEn } : {}),
      ...(input.nameBn !== undefined ? { nameBn: input.nameBn } : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(categories.tenantId, validTenantId),
        eq(categories.id, validCategoryId),
      ),
    )
    .returning();

  return updated ?? null;
}

export async function deleteCategory(
  tx: DbTx,
  tenantId: string,
  categoryId: string,
): Promise<boolean> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validCategoryId = uuidSchema.parse(categoryId);
  const deleted = await tx
    .delete(categories)
    .where(
      and(
        eq(categories.tenantId, validTenantId),
        eq(categories.id, validCategoryId),
      ),
    )
    .returning({ id: categories.id });

  return deleted.length > 0;
}

// ---- Products ----

export async function listProducts(
  tx: DbTx,
  tenantId: string,
  options?: { status?: ProductStatus; limit?: number },
): Promise<Product[]> {
  const validTenantId = uuidSchema.parse(tenantId);
  const limit = Math.min(Math.max(options?.limit ?? 50, 1), 100);
  const conditions = [eq(products.tenantId, validTenantId)];
  if (options?.status) {
    conditions.push(eq(products.status, options.status));
  }

  return tx
    .select()
    .from(products)
    .where(and(...conditions))
    .orderBy(desc(products.updatedAt))
    .limit(limit);
}

export async function getProductById(
  tx: DbTx,
  tenantId: string,
  productId: string,
): Promise<Product | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validProductId = uuidSchema.parse(productId);
  const rows = await tx
    .select()
    .from(products)
    .where(
      and(
        eq(products.tenantId, validTenantId),
        eq(products.id, validProductId),
      ),
    )
    .limit(1);

  return rows[0] ?? null;
}

export async function createProduct(
  tx: DbTx,
  tenantId: string,
  input: {
    categoryId: string;
    slug: string;
    titleEn: string;
    titleBn?: string | null;
    searchKeywords?: string;
    descriptionEn?: string;
    descriptionBn?: string;
    status?: ProductStatus;
  },
): Promise<Product> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validCategoryId = uuidSchema.parse(input.categoryId);
  const [inserted] = await tx
    .insert(products)
    .values({
      tenantId: validTenantId,
      categoryId: validCategoryId,
      slug: input.slug,
      titleEn: input.titleEn,
      titleBn: input.titleBn ?? null,
      searchKeywords: input.searchKeywords ?? "",
      descriptionEn: input.descriptionEn ?? "",
      descriptionBn: input.descriptionBn ?? "",
      status: input.status ?? "draft",
    })
    .returning();

  if (!inserted) {
    throw new Error("Failed to create product.");
  }
  return inserted;
}

export async function updateProduct(
  tx: DbTx,
  tenantId: string,
  productId: string,
  input: {
    categoryId?: string | undefined;
    slug?: string | undefined;
    titleEn?: string | undefined;
    titleBn?: string | null | undefined;
    searchKeywords?: string | undefined;
    descriptionEn?: string | undefined;
    descriptionBn?: string | undefined;
    status?: ProductStatus | undefined;
  },
): Promise<Product | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validProductId = uuidSchema.parse(productId);
  const [updated] = await tx
    .update(products)
    .set({
      ...(input.categoryId !== undefined
        ? { categoryId: uuidSchema.parse(input.categoryId) }
        : {}),
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      ...(input.titleEn !== undefined ? { titleEn: input.titleEn } : {}),
      ...(input.titleBn !== undefined ? { titleBn: input.titleBn } : {}),
      ...(input.searchKeywords !== undefined
        ? { searchKeywords: input.searchKeywords }
        : {}),
      ...(input.descriptionEn !== undefined
        ? { descriptionEn: input.descriptionEn }
        : {}),
      ...(input.descriptionBn !== undefined
        ? { descriptionBn: input.descriptionBn }
        : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(products.tenantId, validTenantId),
        eq(products.id, validProductId),
      ),
    )
    .returning();

  return updated ?? null;
}

export async function deleteProduct(
  tx: DbTx,
  tenantId: string,
  productId: string,
): Promise<{ deleted: boolean; deletedStorageKeys: string[] }> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validProductId = uuidSchema.parse(productId);

  const mediaRows = await tx
    .select({ storageKey: productMedia.storageKey })
    .from(productMedia)
    .where(
      and(
        eq(productMedia.tenantId, validTenantId),
        eq(productMedia.productId, validProductId),
      ),
    );

  const deletedRows = await tx
    .delete(products)
    .where(
      and(
        eq(products.tenantId, validTenantId),
        eq(products.id, validProductId),
      ),
    )
    .returning({ id: products.id });

  if (deletedRows.length === 0) {
    return { deleted: false, deletedStorageKeys: [] };
  }

  return {
    deleted: true,
    deletedStorageKeys: mediaRows.map((row) => row.storageKey),
  };
}

export async function searchProducts(
  tx: DbTx,
  tenantId: string,
  query: string,
  options?: { status?: ProductStatus; categorySlug?: string; limit?: number },
): Promise<Product[]> {
  const validTenantId = uuidSchema.parse(tenantId);
  const trimmedQuery = query.trim().slice(0, 100);
  const normalizedCategorySlug = options?.categorySlug?.trim().toLowerCase();
  const limit = Math.min(Math.max(options?.limit ?? 24, 1), 100);

  if (trimmedQuery.length < 2) {
    const conditions = [eq(products.tenantId, validTenantId)];
    if (options?.status) {
      conditions.push(eq(products.status, options.status));
    }

    if (normalizedCategorySlug) {
      const rows = await tx
        .select({ product: products })
        .from(products)
        .innerJoin(
          categories,
          and(
            eq(categories.tenantId, products.tenantId),
            eq(categories.id, products.categoryId),
          ),
        )
        .where(
          and(...conditions, eq(categories.slug, normalizedCategorySlug)),
        )
        .orderBy(desc(products.updatedAt))
        .limit(limit);
      return rows.map((row) => row.product);
    }

    return listProducts(tx, validTenantId, {
      ...(options?.status !== undefined ? { status: options.status } : {}),
      limit,
    });
  }

  await tx.execute(
    sql`SELECT set_config('pg_trgm.word_similarity_threshold', '0.35', true)`,
  );

  const statusCondition = options?.status
    ? eq(products.status, options.status)
    : sql`true`;

  const searchPredicate = sql`(
    ${trimmedQuery} <% "products"."search_text"
    OR "products"."search_vector" @@ websearch_to_tsquery('simple', ${trimmedQuery})
  )`;

  const orderByRank = desc(
    sql`(
      ts_rank("products"."search_vector", websearch_to_tsquery('simple', ${trimmedQuery})) +
      word_similarity(${trimmedQuery}, "products"."search_text")
    )`,
  );

  if (normalizedCategorySlug) {
    const rows = await tx
      .select({ product: products })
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
          statusCondition,
          eq(categories.slug, normalizedCategorySlug),
          searchPredicate,
        ),
      )
      .orderBy(orderByRank, desc(products.updatedAt))
      .limit(limit);
    return rows.map((row) => row.product);
  }

  return tx
    .select()
    .from(products)
    .where(
      and(eq(products.tenantId, validTenantId), statusCondition, searchPredicate),
    )
    .orderBy(orderByRank, desc(products.updatedAt))
    .limit(limit);
}

// ---- Product Variants ----

export async function listVariantsByProduct(
  tx: DbTx,
  tenantId: string,
  productId: string,
): Promise<ProductVariant[]> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validProductId = uuidSchema.parse(productId);
  return tx
    .select()
    .from(productVariants)
    .where(
      and(
        eq(productVariants.tenantId, validTenantId),
        eq(productVariants.productId, validProductId),
      ),
    )
    .orderBy(asc(productVariants.createdAt));
}

export async function createVariant(
  tx: DbTx,
  tenantId: string,
  productId: string,
  input: {
    sku: string;
    title: string;
    optionsJson?: Record<string, string | undefined> | undefined;
    pricePaisa: number;
    compareAtPaisa?: number | null | undefined;
    stockQty?: number | undefined;
  },
): Promise<ProductVariant> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validProductId = uuidSchema.parse(productId);
  const [inserted] = await tx
    .insert(productVariants)
    .values({
      tenantId: validTenantId,
      productId: validProductId,
      sku: input.sku,
      title: input.title,
      optionsJson: input.optionsJson ?? {},
      pricePaisa: input.pricePaisa,
      compareAtPaisa: input.compareAtPaisa ?? null,
      stockQty: input.stockQty ?? 0,
    })
    .returning();

  if (!inserted) {
    throw new Error("Failed to create product variant.");
  }
  return inserted;
}

export async function updateVariant(
  tx: DbTx,
  tenantId: string,
  variantId: string,
  input: {
    sku?: string | undefined;
    title?: string | undefined;
    optionsJson?: Record<string, string | undefined> | undefined;
    pricePaisa?: number | undefined;
    compareAtPaisa?: number | null | undefined;
    stockQty?: number | undefined;
  },
): Promise<ProductVariant | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validVariantId = uuidSchema.parse(variantId);
  const [updated] = await tx
    .update(productVariants)
    .set({
      ...(input.sku !== undefined ? { sku: input.sku } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.optionsJson !== undefined
        ? { optionsJson: input.optionsJson }
        : {}),
      ...(input.pricePaisa !== undefined
        ? { pricePaisa: input.pricePaisa }
        : {}),
      ...(input.compareAtPaisa !== undefined
        ? { compareAtPaisa: input.compareAtPaisa }
        : {}),
      ...(input.stockQty !== undefined ? { stockQty: input.stockQty } : {}),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(productVariants.tenantId, validTenantId),
        eq(productVariants.id, validVariantId),
      ),
    )
    .returning();

  return updated ?? null;
}

export async function deleteVariant(
  tx: DbTx,
  tenantId: string,
  variantId: string,
): Promise<boolean> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validVariantId = uuidSchema.parse(variantId);
  const deleted = await tx
    .delete(productVariants)
    .where(
      and(
        eq(productVariants.tenantId, validTenantId),
        eq(productVariants.id, validVariantId),
      ),
    )
    .returning({ id: productVariants.id });

  return deleted.length > 0;
}

// ---- Product Media ----

export async function listMediaByProduct(
  tx: DbTx,
  tenantId: string,
  productId: string,
): Promise<ProductMedia[]> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validProductId = uuidSchema.parse(productId);
  return tx
    .select()
    .from(productMedia)
    .where(
      and(
        eq(productMedia.tenantId, validTenantId),
        eq(productMedia.productId, validProductId),
      ),
    )
    .orderBy(asc(productMedia.sortOrder), asc(productMedia.createdAt));
}

export async function createProductMedia(
  tx: DbTx,
  tenantId: string,
  input: {
    productId: string;
    variantId?: string | null;
    storageKey: string;
    altText?: string;
    sortOrder?: number;
  },
): Promise<ProductMedia | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validProductId = uuidSchema.parse(input.productId);

  const ownedProduct = await getProductById(tx, validTenantId, validProductId);
  if (!ownedProduct) {
    return null;
  }

  const validVariantId =
    input.variantId !== undefined && input.variantId !== null
      ? uuidSchema.parse(input.variantId)
      : null;

  const [inserted] = await tx
    .insert(productMedia)
    .values({
      tenantId: validTenantId,
      productId: validProductId,
      variantId: validVariantId,
      storageKey: input.storageKey,
      altText: input.altText ?? "",
      sortOrder: input.sortOrder ?? 0,
    })
    .returning();

  return inserted ?? null;
}

export async function deleteProductMedia(
  tx: DbTx,
  tenantId: string,
  mediaId: string,
): Promise<{ storageKey: string } | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validMediaId = uuidSchema.parse(mediaId);
  const deleted = await tx
    .delete(productMedia)
    .where(
      and(
        eq(productMedia.tenantId, validTenantId),
        eq(productMedia.id, validMediaId),
      ),
    )
    .returning({ storageKey: productMedia.storageKey });

  return deleted[0] ?? null;
}

export async function getProductMediaForOptimization(
  tx: DbTx,
  tenantId: string,
  mediaId: string,
): Promise<ProductMedia | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validMediaId = uuidSchema.parse(mediaId);
  const [row] = await tx
    .select()
    .from(productMedia)
    .where(
      and(
        eq(productMedia.tenantId, validTenantId),
        eq(productMedia.id, validMediaId),
      ),
    )
    .limit(1);

  return row ?? null;
}

/**
 * Atomically transitions a `product_media` row from `raw` to `optimized` with a
 * new WebP storage key, fenced on `(tenant_id, id, storage_key = rawStorageKey, media_status = 'raw')`.
 */
export async function markProductMediaOptimizedCas(
  tx: DbTx,
  tenantId: string,
  input: {
    mediaId: string;
    rawStorageKey: string;
    newStorageKey: string;
  },
): Promise<ProductMedia | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validMediaId = uuidSchema.parse(input.mediaId);
  const [updated] = await tx
    .update(productMedia)
    .set({
      storageKey: input.newStorageKey,
      mediaStatus: "optimized",
    })
    .where(
      and(
        eq(productMedia.tenantId, validTenantId),
        eq(productMedia.id, validMediaId),
        eq(productMedia.storageKey, input.rawStorageKey),
        eq(productMedia.mediaStatus, "raw"),
      ),
    )
    .returning();

  return updated ?? null;
}

/**
 * Marks a `product_media` row `failed` inside `withTenant()`, keeping `rawStorageKey`
 * live as fallback so storefront images never break.
 */
export async function markProductMediaFailed(
  tx: DbTx,
  tenantId: string,
  input: {
    mediaId: string;
    rawStorageKey: string;
  },
): Promise<ProductMedia | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validMediaId = uuidSchema.parse(input.mediaId);
  const [updated] = await tx
    .update(productMedia)
    .set({
      mediaStatus: "failed",
    })
    .where(
      and(
        eq(productMedia.tenantId, validTenantId),
        eq(productMedia.id, validMediaId),
        eq(productMedia.storageKey, input.rawStorageKey),
        eq(productMedia.mediaStatus, "raw"),
      ),
    )
    .returning();

  return updated ?? null;
}

// ---- Volume Bundles ----

export async function listVolumeBundlesByProduct(
  tx: DbTx,
  tenantId: string,
  productId: string,
): Promise<VolumeBundle[]> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validProductId = uuidSchema.parse(productId);
  return tx
    .select()
    .from(volumeBundles)
    .where(
      and(
        eq(volumeBundles.tenantId, validTenantId),
        eq(volumeBundles.productId, validProductId),
      ),
    )
    .orderBy(asc(volumeBundles.minQty));
}

export async function createVolumeBundle(
  tx: DbTx,
  tenantId: string,
  input: {
    productId: string;
    minQty: number;
    discountType: DiscountType;
    discountValue: number;
  },
): Promise<VolumeBundle> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validProductId = uuidSchema.parse(input.productId);
  const [inserted] = await tx
    .insert(volumeBundles)
    .values({
      tenantId: validTenantId,
      productId: validProductId,
      minQty: input.minQty,
      discountType: input.discountType,
      discountValue: input.discountValue,
    })
    .returning();

  if (!inserted) {
    throw new Error("Failed to create volume bundle.");
  }
  return inserted;
}

export async function updateVolumeBundle(
  tx: DbTx,
  tenantId: string,
  bundleId: string,
  input: {
    minQty?: number | undefined;
    discountType?: DiscountType | undefined;
    discountValue?: number | undefined;
  },
): Promise<VolumeBundle | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validBundleId = uuidSchema.parse(bundleId);
  const [updated] = await tx
    .update(volumeBundles)
    .set({
      ...(input.minQty !== undefined ? { minQty: input.minQty } : {}),
      ...(input.discountType !== undefined
        ? { discountType: input.discountType }
        : {}),
      ...(input.discountValue !== undefined
        ? { discountValue: input.discountValue }
        : {}),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(volumeBundles.tenantId, validTenantId),
        eq(volumeBundles.id, validBundleId),
      ),
    )
    .returning();

  return updated ?? null;
}

export async function deleteVolumeBundle(
  tx: DbTx,
  tenantId: string,
  bundleId: string,
): Promise<boolean> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validBundleId = uuidSchema.parse(bundleId);
  const deleted = await tx
    .delete(volumeBundles)
    .where(
      and(
        eq(volumeBundles.tenantId, validTenantId),
        eq(volumeBundles.id, validBundleId),
      ),
    )
    .returning({ id: volumeBundles.id });

  return deleted.length > 0;
}

// ---- Coupons ----

export async function listCoupons(
  tx: DbTx,
  tenantId: string,
): Promise<Coupon[]> {
  const validTenantId = uuidSchema.parse(tenantId);
  return tx
    .select()
    .from(coupons)
    .where(eq(coupons.tenantId, validTenantId))
    .orderBy(desc(coupons.createdAt));
}

export async function createCoupon(
  tx: DbTx,
  tenantId: string,
  input: {
    code: string;
    discountType: DiscountType;
    discountValue: number;
    maxDiscountPaisa?: number | null;
    minOrderPaisa?: number;
    startsAt?: Date | null;
    expiresAt?: Date | null;
    maxUses?: number | null;
    isActive?: boolean;
  },
): Promise<Coupon> {
  const validTenantId = uuidSchema.parse(tenantId);
  const [inserted] = await tx
    .insert(coupons)
    .values({
      tenantId: validTenantId,
      code: input.code.trim().toUpperCase(),
      discountType: input.discountType,
      discountValue: input.discountValue,
      maxDiscountPaisa: input.maxDiscountPaisa ?? null,
      minOrderPaisa: input.minOrderPaisa ?? 0,
      startsAt: input.startsAt ?? null,
      expiresAt: input.expiresAt ?? null,
      maxUses: input.maxUses ?? null,
      isActive: input.isActive ?? true,
    })
    .returning();

  if (!inserted) {
    throw new Error("Failed to create coupon.");
  }
  return inserted;
}

export async function updateCoupon(
  tx: DbTx,
  tenantId: string,
  couponId: string,
  input: {
    code?: string | undefined;
    discountType?: DiscountType | undefined;
    discountValue?: number | undefined;
    maxDiscountPaisa?: number | null | undefined;
    minOrderPaisa?: number | undefined;
    startsAt?: Date | null | undefined;
    expiresAt?: Date | null | undefined;
    maxUses?: number | null | undefined;
    isActive?: boolean | undefined;
  },
): Promise<Coupon | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validCouponId = uuidSchema.parse(couponId);
  const [updated] = await tx
    .update(coupons)
    .set({
      ...(input.code !== undefined
        ? { code: input.code.trim().toUpperCase() }
        : {}),
      ...(input.discountType !== undefined
        ? { discountType: input.discountType }
        : {}),
      ...(input.discountValue !== undefined
        ? { discountValue: input.discountValue }
        : {}),
      ...(input.maxDiscountPaisa !== undefined
        ? { maxDiscountPaisa: input.maxDiscountPaisa }
        : {}),
      ...(input.minOrderPaisa !== undefined
        ? { minOrderPaisa: input.minOrderPaisa }
        : {}),
      ...(input.startsAt !== undefined ? { startsAt: input.startsAt } : {}),
      ...(input.expiresAt !== undefined ? { expiresAt: input.expiresAt } : {}),
      ...(input.maxUses !== undefined ? { maxUses: input.maxUses } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      updatedAt: new Date(),
    })
    .where(
      and(eq(coupons.tenantId, validTenantId), eq(coupons.id, validCouponId)),
    )
    .returning();

  return updated ?? null;
}

export async function deleteCoupon(
  tx: DbTx,
  tenantId: string,
  couponId: string,
): Promise<boolean> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validCouponId = uuidSchema.parse(couponId);
  const deleted = await tx
    .delete(coupons)
    .where(
      and(eq(coupons.tenantId, validTenantId), eq(coupons.id, validCouponId)),
    )
    .returning({ id: coupons.id });

  return deleted.length > 0;
}
