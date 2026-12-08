import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
  cartQuoteRequestSchema,
  codCheckoutRequestSchema,
  computeStorefrontPricingWaterfall,
  deduplicateCartLines,
  mfsCheckoutRequestSchema,
  StorefrontAppError,
  type CartQuoteRequest,
  type CodCheckoutRequest,
  type DeliveryZone,
  type DiscountType,
  type MfsCheckoutRequest,
  type MfsProvider,
  type PaymentMethod,
  type VolumeBundleTier,
  type WaterfallCouponResult,
} from "@haatghor/shared";
import type { DbClient, DbTx } from "../client";
import {
  coupons,
  deliveryRules,
  orderEvents,
  orderItems,
  orders,
  products,
  productVariants,
  tenantPaymentConfigs,
  volumeBundles,
  type Order,
  type OrderItem,
} from "../schema/index";
import { withTenant } from "../tenant";
import {
  deriveReceiptToken,
  hashReceiptToken,
  resolveIdempotentReceiptToken,
} from "./receipt-token";

const uuidSchema = z.string().uuid();
const CROCKFORD_BASE32_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const DHAKA_UTC_OFFSET_MS = 6 * 60 * 60 * 1000;
const MAX_PENDING_MFS_ORDERS_PER_PHONE = 3;

export type QuotedCartLineStatus =
  | "available"
  | "insufficient_stock"
  | "unavailable";

export interface QuotedCartLine {
  variantId: string;
  productId: string | null;
  productSlug: string | null;
  productTitleEn: string | null;
  productTitleBn: string | null;
  variantTitle: string | null;
  sku: string | null;
  unitPricePaisa: number;
  requestedQty: number;
  availableStockQty: number;
  effectiveQty: number;
  status: QuotedCartLineStatus;
  rawSubtotalPaisa: number;
  bundleDiscountPaisa: number;
  lineTotalPaisa: number;
}

export interface StorefrontCartQuote {
  lines: QuotedCartLine[];
  canCheckout: boolean;
  deliveryZone: DeliveryZone;
  rawSubtotalPaisa: number;
  bundleDiscountPaisa: number;
  netMerchandisePaisa: number;
  couponDiscountPaisa: number;
  discountedMerchandisePaisa: number;
  freeShipping: boolean;
  deliveryFeePaisa: number;
  amountToFreeShippingPaisa: number | null;
  totalPaisa: number;
  coupon: WaterfallCouponResult;
}

export interface PlaceGuestCodOrderOptions {
  db?: DbClient;
  receiptTokenSecret?: string;
  previousReceiptTokenSecret?: string;
}

export interface PlaceGuestCodOrderResult {
  created: boolean;
  order: Order;
  items: OrderItem[];
  receiptToken: string;
}

interface CheckoutVariantUpdateRow {
  [key: string]: unknown;
  variant_id: string;
  requested_qty: number;
  found_variant_id: string | null;
  product_id: string | null;
  variant_title: string | null;
  sku: string | null;
  price_paisa: number | null;
  pre_stock_qty: number | null;
  product_status: string | null;
  product_title_en: string | null;
  product_title_bn: string | null;
  decremented: boolean;
}

function generateCrockfordOrderNumber(now: Date = new Date()): string {
  const dhakaNow = new Date(now.getTime() + DHAKA_UTC_OFFSET_MS);
  const yy = String(dhakaNow.getUTCFullYear()).slice(-2);
  const mm = String(dhakaNow.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dhakaNow.getUTCDate()).padStart(2, "0");

  const bytes = randomBytes(10);
  let suffix = "";
  for (const byte of bytes) {
    // 256 is an exact multiple of 32, avoiding modulo bias across Crockford symbols.
    suffix += CROCKFORD_BASE32_ALPHABET[byte & 31] ?? "0";
  }

  return `HG-${yy}${mm}${dd}-${suffix}`;
}

/**
 * Preserves the exact Gate 3 canonical SHA-256 payload digest for COD rows so
 * pre-Gate-4 idempotency retries match unchanged.
 */
function computeCanonicalCodPayloadHash(input: {
  lines: ReadonlyArray<{ variantId: string; qty: number }>;
  deliveryZone: DeliveryZone;
  couponCode: string | null;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  customerNote: string;
}): string {
  const canonicalJson = JSON.stringify({
    lines: input.lines,
    deliveryZone: input.deliveryZone,
    couponCode: input.couponCode,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    deliveryAddress: input.deliveryAddress,
    customerNote: input.customerNote,
  });
  return createHash("sha256").update(canonicalJson).digest("hex");
}

function computeCanonicalMfsPayloadHash(input: {
  paymentMethod: "manual_mfs";
  mfsProvider: MfsProvider;
  mfsTrxId: string;
  mfsSenderPhone: string;
  lines: ReadonlyArray<{ variantId: string; qty: number }>;
  deliveryZone: DeliveryZone;
  couponCode: string | null;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  customerNote: string;
}): string {
  const canonicalJson = JSON.stringify({
    paymentMethod: input.paymentMethod,
    mfsProvider: input.mfsProvider,
    mfsTrxId: input.mfsTrxId,
    mfsSenderPhone: input.mfsSenderPhone,
    lines: input.lines,
    deliveryZone: input.deliveryZone,
    couponCode: input.couponCode,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    deliveryAddress: input.deliveryAddress,
    customerNote: input.customerNote,
  });
  return createHash("sha256").update(canonicalJson).digest("hex");
}

function extractPgConstraintInfo(error: unknown): {
  code?: string;
  constraint?: string;
} {
  if (typeof error !== "object" || error === null) {
    return {};
  }
  const record = error as {
    code?: unknown;
    constraint?: unknown;
    cause?: unknown;
  };
  if (typeof record.code === "string") {
    return {
      code: record.code,
      ...(typeof record.constraint === "string"
        ? { constraint: record.constraint }
        : {}),
    };
  }
  if (record.cause !== undefined) {
    return extractPgConstraintInfo(record.cause);
  }
  return {};
}

export async function quoteStorefrontCart(
  tx: DbTx,
  tenantId: string,
  input: CartQuoteRequest,
): Promise<StorefrontCartQuote> {
  const validTenantId = uuidSchema.parse(tenantId);
  const parsed = cartQuoteRequestSchema.parse(input);
  const deduplicatedLines = deduplicateCartLines(parsed.lines);

  const [deliveryRuleRow] = await tx
    .select({
      feePaisa: deliveryRules.feePaisa,
      freeShippingThresholdPaisa: deliveryRules.freeShippingThresholdPaisa,
    })
    .from(deliveryRules)
    .where(
      and(
        eq(deliveryRules.tenantId, validTenantId),
        eq(deliveryRules.zone, parsed.deliveryZone),
      ),
    )
    .limit(1);

  if (!deliveryRuleRow) {
    throw new StorefrontAppError(
      "DELIVERY_ZONE_UNAVAILABLE",
      "Selected delivery zone is not available for this store.",
      422,
    );
  }

  if (deduplicatedLines.length === 0) {
    const emptyWaterfall = computeStorefrontPricingWaterfall({
      lines: [],
      deliveryRule: deliveryRuleRow,
      requestedCouponCode: parsed.couponCode,
      coupon: null,
    });
    return {
      lines: [],
      canCheckout: false,
      deliveryZone: parsed.deliveryZone,
      ...emptyWaterfall,
    };
  }

  const requestedVariantIds = deduplicatedLines.map((line) => line.variantId);
  const variantRows = await tx
    .select({
      variantId: productVariants.id,
      productId: products.id,
      productSlug: products.slug,
      productTitleEn: products.titleEn,
      productTitleBn: products.titleBn,
      productStatus: products.status,
      variantTitle: productVariants.title,
      sku: productVariants.sku,
      pricePaisa: productVariants.pricePaisa,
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
        inArray(productVariants.id, requestedVariantIds),
      ),
    );

  const variantById = new Map(
    variantRows.map((row) => [row.variantId, row]),
  );

  const activeProductIds = Array.from(
    new Set(
      variantRows
        .filter((row) => row.productStatus === "active")
        .map((row) => row.productId),
    ),
  );

  const bundleRows =
    activeProductIds.length > 0
      ? await tx
          .select({
            productId: volumeBundles.productId,
            minQty: volumeBundles.minQty,
            discountType: volumeBundles.discountType,
            discountValue: volumeBundles.discountValue,
          })
          .from(volumeBundles)
          .where(
            and(
              eq(volumeBundles.tenantId, validTenantId),
              inArray(volumeBundles.productId, activeProductIds),
            ),
          )
      : [];

  const bundlesByProduct = new Map<string, VolumeBundleTier[]>();
  for (const bundle of bundleRows) {
    const list = bundlesByProduct.get(bundle.productId) ?? [];
    list.push({
      minQty: bundle.minQty,
      discountType: bundle.discountType as DiscountType,
      discountValue: bundle.discountValue,
    });
    bundlesByProduct.set(bundle.productId, list);
  }

  const couponRow = parsed.couponCode
    ? (
        await tx
          .select()
          .from(coupons)
          .where(
            and(
              eq(coupons.tenantId, validTenantId),
              eq(coupons.code, parsed.couponCode),
            ),
          )
          .limit(1)
      )[0] ?? null
    : null;

  const lineInputs: Array<{
    requested: { variantId: string; qty: number };
    row: (typeof variantRows)[number] | null;
    status: QuotedCartLineStatus;
    availableStockQty: number;
    effectiveQty: number;
    bundles: VolumeBundleTier[];
  }> = [];

  for (const line of deduplicatedLines) {
    const row = variantById.get(line.variantId) ?? null;
    if (!row || row.productStatus !== "active" || row.stockQty <= 0) {
      lineInputs.push({
        requested: line,
        row,
        status: "unavailable",
        availableStockQty: row && row.productStatus === "active" ? row.stockQty : 0,
        effectiveQty: 0,
        bundles: [],
      });
      continue;
    }

    if (line.qty > row.stockQty) {
      lineInputs.push({
        requested: line,
        row,
        status: "insufficient_stock",
        availableStockQty: row.stockQty,
        effectiveQty: row.stockQty,
        bundles: bundlesByProduct.get(row.productId) ?? [],
      });
      continue;
    }

    lineInputs.push({
      requested: line,
      row,
      status: "available",
      availableStockQty: row.stockQty,
      effectiveQty: line.qty,
      bundles: bundlesByProduct.get(row.productId) ?? [],
    });
  }

  const waterfall = computeStorefrontPricingWaterfall({
    lines: lineInputs.map((entry) => ({
      variantId: entry.requested.variantId,
      unitPricePaisa: entry.row ? entry.row.pricePaisa : 0,
      effectiveQty: entry.effectiveQty,
      bundles: entry.bundles,
    })),
    deliveryRule: deliveryRuleRow,
    requestedCouponCode: parsed.couponCode,
    coupon: couponRow
      ? {
          code: couponRow.code,
          isActive: couponRow.isActive,
          discountType: couponRow.discountType as DiscountType,
          discountValue: couponRow.discountValue,
          maxDiscountPaisa: couponRow.maxDiscountPaisa,
          minOrderPaisa: couponRow.minOrderPaisa,
          startsAt: couponRow.startsAt,
          expiresAt: couponRow.expiresAt,
          maxUses: couponRow.maxUses,
          usedCount: couponRow.usedCount,
        }
      : null,
  });

  const quotedLines: QuotedCartLine[] = lineInputs.map((entry, idx) => {
    const breakdown = waterfall.lineBreakdowns[idx];
    return {
      variantId: entry.requested.variantId,
      productId: entry.row?.productId ?? null,
      productSlug: entry.row?.productSlug ?? null,
      productTitleEn: entry.row?.productTitleEn ?? null,
      productTitleBn: entry.row?.productTitleBn ?? null,
      variantTitle: entry.row?.variantTitle ?? null,
      sku: entry.row?.sku ?? null,
      unitPricePaisa: entry.row?.pricePaisa ?? 0,
      requestedQty: entry.requested.qty,
      availableStockQty: entry.availableStockQty,
      effectiveQty: entry.effectiveQty,
      status: entry.status,
      rawSubtotalPaisa: breakdown?.rawSubtotalPaisa ?? 0,
      bundleDiscountPaisa: breakdown?.bundleDiscountPaisa ?? 0,
      lineTotalPaisa: breakdown?.lineTotalPaisa ?? 0,
    };
  });

  const canCheckout =
    quotedLines.length > 0 &&
    quotedLines.every((line) => line.status === "available");

  return {
    lines: quotedLines,
    canCheckout,
    deliveryZone: parsed.deliveryZone,
    rawSubtotalPaisa: waterfall.rawSubtotalPaisa,
    bundleDiscountPaisa: waterfall.bundleDiscountPaisa,
    netMerchandisePaisa: waterfall.netMerchandisePaisa,
    couponDiscountPaisa: waterfall.couponDiscountPaisa,
    discountedMerchandisePaisa: waterfall.discountedMerchandisePaisa,
    freeShipping: waterfall.freeShipping,
    deliveryFeePaisa: waterfall.deliveryFeePaisa,
    amountToFreeShippingPaisa: waterfall.amountToFreeShippingPaisa,
    totalPaisa: waterfall.totalPaisa,
    coupon: waterfall.coupon,
  };
}

interface InternalCheckoutParams {
  validTenantId: string;
  paymentMethod: PaymentMethod;
  payloadHash: string;
  parsedBase: CodCheckoutRequest;
  mfsDetails: {
    mfsProvider: MfsProvider;
    mfsTrxId: string;
    mfsSenderPhone: string;
  } | null;
  options: PlaceGuestCodOrderOptions;
}

async function resolveIdempotentOrderMatch(
  tx: DbTx,
  validTenantId: string,
  idempotencyKey: string,
  payloadHash: string,
  options: PlaceGuestCodOrderOptions,
): Promise<PlaceGuestCodOrderResult | null> {
  const [existingOrder] = await tx
    .select()
    .from(orders)
    .where(
      and(
        eq(orders.tenantId, validTenantId),
        eq(orders.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1);

  if (!existingOrder) {
    return null;
  }

  if (existingOrder.payloadHash !== payloadHash) {
    throw new StorefrontAppError(
      "IDEMPOTENCY_CONFLICT",
      "Idempotency key was already used with a different checkout payload.",
      409,
    );
  }

  const existingItems = await tx
    .select()
    .from(orderItems)
    .where(
      and(
        eq(orderItems.tenantId, validTenantId),
        eq(orderItems.orderId, existingOrder.id),
      ),
    )
    .orderBy(asc(orderItems.createdAt), asc(orderItems.id));

  const receiptToken = resolveIdempotentReceiptToken({
    tenantId: validTenantId,
    orderId: existingOrder.id,
    idempotencyKey: existingOrder.idempotencyKey,
    expectedHash: existingOrder.receiptTokenHash,
    secret: options.receiptTokenSecret,
    previousSecret: options.previousReceiptTokenSecret,
  });

  return {
    created: false,
    order: existingOrder,
    items: existingItems,
    receiptToken,
  };
}

async function executeGuestOrderCheckout(
  params: InternalCheckoutParams,
): Promise<PlaceGuestCodOrderResult> {
  const { validTenantId, paymentMethod, payloadHash, parsedBase, mfsDetails, options } =
    params;
  const deduplicatedLines = deduplicateCartLines(parsedBase.lines);

  const runCheckout = () =>
    withTenant(
      validTenantId,
      async (tx) => {
        // 1. Serialize concurrent identical (tenantId, idempotencyKey) retries.
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtext(${validTenantId}::text), hashtext(${parsedBase.idempotencyKey}))`,
        );

        // 2. Return idempotent match or fail with 409 IDEMPOTENCY_CONFLICT.
        const idempotentMatch = await resolveIdempotentOrderMatch(
          tx,
          validTenantId,
          parsedBase.idempotencyKey,
          payloadHash,
          options,
        );
        if (idempotentMatch) {
          return idempotentMatch;
        }

        // 2b. Manual MFS pre-checks (phone advisory lock before product_variants lock).
        let snapshottedReceiverNumber: string | null = null;
        if (paymentMethod === "manual_mfs" && mfsDetails) {
          const capLockKey = `mfs_cap:${parsedBase.customerPhone}`;
          await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtext(${validTenantId}::text), hashtext(${capLockKey}))`,
          );

          const [paymentConfig] = await tx
            .select({
              accountNumber: tenantPaymentConfigs.accountNumber,
              isActive: tenantPaymentConfigs.isActive,
            })
            .from(tenantPaymentConfigs)
            .where(
              and(
                eq(tenantPaymentConfigs.tenantId, validTenantId),
                eq(tenantPaymentConfigs.provider, mfsDetails.mfsProvider),
              ),
            )
            .limit(1);

          if (!paymentConfig || !paymentConfig.isActive) {
            throw new StorefrontAppError(
              "PAYMENT_METHOD_UNAVAILABLE",
              "Selected MFS payment method is currently unavailable for this store.",
              422,
            );
          }
          snapshottedReceiverNumber = paymentConfig.accountNumber;

          const pendingCountResult = await tx
            .select({ count: sql<number>`count(*)::int` })
            .from(orders)
            .where(
              and(
                eq(orders.tenantId, validTenantId),
                eq(orders.customerPhone, parsedBase.customerPhone),
                eq(orders.paymentStatus, "pending_verification"),
                ne(orders.orderStatus, "cancelled"),
              ),
            );
          const pendingCount = pendingCountResult[0]?.count ?? 0;
          if (pendingCount >= MAX_PENDING_MFS_ORDERS_PER_PHONE) {
            throw new StorefrontAppError(
              "PENDING_MFS_LIMIT",
              "Maximum of 3 unverified Manual MFS orders reached for this phone number.",
              429,
            );
          }
        }

        // 3. Single-query UNNEST CTE variant update in deterministic variantId ASC order.
        const variantIdsArraySql = sql`ARRAY[${sql.join(
          deduplicatedLines.map((line) => sql`${line.variantId}::uuid`),
          sql`, `,
        )}]`;
        const qtysArraySql = sql`ARRAY[${sql.join(
          deduplicatedLines.map((line) => sql`${line.qty}::int`),
          sql`, `,
        )}]`;

        const cteResult = await tx.execute<CheckoutVariantUpdateRow>(sql`
          WITH requested AS (
            SELECT u.variant_id, u.qty
            FROM unnest(${variantIdsArraySql}, ${qtysArraySql}) AS u(variant_id, qty)
            ORDER BY u.variant_id ASC
          ),
          locked_variants AS (
            SELECT
              pv.id,
              pv.tenant_id,
              pv.product_id,
              pv.title,
              pv.sku,
              pv.price_paisa,
              pv.stock_qty,
              p.status AS product_status,
              p.title_en AS product_title_en,
              p.title_bn AS product_title_bn
            FROM product_variants pv
            INNER JOIN products p
              ON p.tenant_id = pv.tenant_id
             AND p.id = pv.product_id
            WHERE pv.tenant_id = ${validTenantId}::uuid
              AND pv.id IN (SELECT variant_id FROM requested)
            ORDER BY pv.id ASC
            FOR UPDATE OF pv
          ),
          inspected AS (
            SELECT
              r.variant_id,
              r.qty AS requested_qty,
              lv.id AS found_variant_id,
              lv.product_id,
              lv.title AS variant_title,
              lv.sku,
              lv.price_paisa,
              lv.stock_qty AS pre_stock_qty,
              lv.product_status,
              lv.product_title_en,
              lv.product_title_bn
            FROM requested r
            LEFT JOIN locked_variants lv ON lv.id = r.variant_id
            ORDER BY r.variant_id ASC
          ),
          availability AS (
            SELECT
              COUNT(*) FILTER (
                WHERE found_variant_id IS NULL OR product_status <> 'active'
              )::int AS unavailable_count,
              COUNT(*) FILTER (
                WHERE found_variant_id IS NOT NULL
                  AND product_status = 'active'
                  AND pre_stock_qty < requested_qty
              )::int AS insufficient_count
            FROM inspected
          ),
          updated AS (
            UPDATE product_variants pv
            SET
              stock_qty = pv.stock_qty - i.requested_qty,
              updated_at = now()
            FROM inspected i, availability a
            WHERE a.unavailable_count = 0
              AND a.insufficient_count = 0
              AND pv.tenant_id = ${validTenantId}::uuid
              AND pv.id = i.variant_id
              AND pv.stock_qty >= i.requested_qty
            RETURNING pv.id AS variant_id
          )
          SELECT
            i.variant_id,
            i.requested_qty,
            i.found_variant_id,
            i.product_id,
            i.variant_title,
            i.sku,
            i.price_paisa,
            i.pre_stock_qty,
            i.product_status,
            i.product_title_en,
            i.product_title_bn,
            (u.variant_id IS NOT NULL) AS decremented
          FROM inspected i
          LEFT JOIN updated u ON u.variant_id = i.variant_id
          ORDER BY i.variant_id ASC
        `);

        const variantRows = cteResult.rows;
        if (variantRows.length !== deduplicatedLines.length) {
          throw new StorefrontAppError(
            "PRODUCT_UNAVAILABLE",
            "One or more selected products are unavailable.",
            409,
          );
        }

        for (const row of variantRows) {
          if (!row.found_variant_id || row.product_status !== "active") {
            throw new StorefrontAppError(
              "PRODUCT_UNAVAILABLE",
              "One or more selected products are unavailable.",
              409,
            );
          }
        }

        for (const row of variantRows) {
          if (
            row.pre_stock_qty === null ||
            row.pre_stock_qty < row.requested_qty ||
            !row.decremented
          ) {
            throw new StorefrontAppError(
              "INSUFFICIENT_STOCK",
              "Requested quantity exceeds available stock.",
              409,
            );
          }
        }

        // 4. Delivery rule lookup + volume bundles + read-only coupon check + waterfall.
        const [deliveryRuleRow] = await tx
          .select({
            feePaisa: deliveryRules.feePaisa,
            freeShippingThresholdPaisa:
              deliveryRules.freeShippingThresholdPaisa,
          })
          .from(deliveryRules)
          .where(
            and(
              eq(deliveryRules.tenantId, validTenantId),
              eq(deliveryRules.zone, parsedBase.deliveryZone),
            ),
          )
          .limit(1);

        if (!deliveryRuleRow) {
          throw new StorefrontAppError(
            "DELIVERY_ZONE_UNAVAILABLE",
            "Selected delivery zone is not available for this store.",
            422,
          );
        }

        const productIds = Array.from(
          new Set(
            variantRows
              .map((row) => row.product_id)
              .filter((id): id is string => id !== null),
          ),
        );

        const bundleRows =
          productIds.length > 0
            ? await tx
                .select({
                  productId: volumeBundles.productId,
                  minQty: volumeBundles.minQty,
                  discountType: volumeBundles.discountType,
                  discountValue: volumeBundles.discountValue,
                })
                .from(volumeBundles)
                .where(
                  and(
                    eq(volumeBundles.tenantId, validTenantId),
                    inArray(volumeBundles.productId, productIds),
                  ),
                )
            : [];

        const bundlesByProduct = new Map<string, VolumeBundleTier[]>();
        for (const bundle of bundleRows) {
          const list = bundlesByProduct.get(bundle.productId) ?? [];
          list.push({
            minQty: bundle.minQty,
            discountType: bundle.discountType as DiscountType,
            discountValue: bundle.discountValue,
          });
          bundlesByProduct.set(bundle.productId, list);
        }

        const couponRow = parsedBase.couponCode
          ? (
              await tx
                .select()
                .from(coupons)
                .where(
                  and(
                    eq(coupons.tenantId, validTenantId),
                    eq(coupons.code, parsedBase.couponCode),
                  ),
                )
                .limit(1)
            )[0] ?? null
          : null;

        const now = new Date();
        const waterfall = computeStorefrontPricingWaterfall({
          lines: variantRows.map((row) => ({
            variantId: row.variant_id,
            unitPricePaisa: row.price_paisa ?? 0,
            effectiveQty: row.requested_qty,
            bundles: row.product_id
              ? (bundlesByProduct.get(row.product_id) ?? [])
              : [],
          })),
          deliveryRule: deliveryRuleRow,
          requestedCouponCode: parsedBase.couponCode,
          coupon: couponRow
            ? {
                code: couponRow.code,
                isActive: couponRow.isActive,
                discountType: couponRow.discountType as DiscountType,
                discountValue: couponRow.discountValue,
                maxDiscountPaisa: couponRow.maxDiscountPaisa,
                minOrderPaisa: couponRow.minOrderPaisa,
                startsAt: couponRow.startsAt,
                expiresAt: couponRow.expiresAt,
                maxUses: couponRow.maxUses,
                usedCount: couponRow.usedCount,
              }
            : null,
          now,
        });

        if (parsedBase.couponCode) {
          if (waterfall.coupon.status === "MIN_ORDER_NOT_MET") {
            throw new StorefrontAppError(
              "MIN_ORDER_NOT_MET",
              "Minimum order amount not met for this coupon.",
              422,
              { minOrderPaisa: waterfall.coupon.minOrderPaisa },
            );
          }
          if (waterfall.coupon.status !== "applied") {
            throw new StorefrontAppError(
              "INVALID_OR_UNAVAILABLE",
              "Coupon code is invalid or unavailable.",
              409,
            );
          }
        }

        if (paymentMethod === "manual_mfs" && waterfall.totalPaisa <= 0) {
          throw new StorefrontAppError(
            "ZERO_TOTAL_MFS_FORBIDDEN",
            "Manual MFS cannot be used for ৳0 orders. Confirm using Cash on Delivery.",
            422,
          );
        }

        // 5. Generate uuidv7(), Crockford Base32 orderNumber, HMAC receiptToken,
        // insert orders + order_items + initial order_events, and update coupons last.
        const idResult = await tx.execute<{ id: string }>(
          sql`SELECT uuidv7() AS id`,
        );
        const orderId = idResult.rows[0]?.id;
        if (!orderId) {
          throw new Error("Failed to generate uuidv7() order ID.");
        }

        const orderNumber = generateCrockfordOrderNumber(now);
        const receiptToken = deriveReceiptToken(
          validTenantId,
          orderId,
          parsedBase.idempotencyKey,
          options.receiptTokenSecret,
        );
        const receiptTokenHash = hashReceiptToken(receiptToken);

        const [insertedOrder] = await tx
          .insert(orders)
          .values({
            id: orderId,
            tenantId: validTenantId,
            orderNumber,
            idempotencyKey: parsedBase.idempotencyKey,
            payloadHash,
            receiptTokenHash,
            customerName: parsedBase.customerName,
            customerPhone: parsedBase.customerPhone,
            deliveryZone: parsedBase.deliveryZone,
            deliveryAddress: parsedBase.deliveryAddress,
            customerNote: parsedBase.customerNote,
            paymentMethod,
            paymentStatus:
              paymentMethod === "manual_mfs"
                ? "pending_verification"
                : "unpaid",
            orderStatus: "pending",
            mfsProvider: mfsDetails ? mfsDetails.mfsProvider : null,
            mfsReceiverNumber: snapshottedReceiverNumber,
            mfsSenderPhone: mfsDetails ? mfsDetails.mfsSenderPhone : null,
            mfsTrxId: mfsDetails ? mfsDetails.mfsTrxId : null,
            couponId:
              couponRow && waterfall.coupon.status === "applied"
                ? couponRow.id
                : null,
            couponCode:
              waterfall.coupon.status === "applied"
                ? waterfall.coupon.code
                : null,
            subtotalPaisa: waterfall.rawSubtotalPaisa,
            bundleDiscountPaisa: waterfall.bundleDiscountPaisa,
            couponDiscountPaisa: waterfall.couponDiscountPaisa,
            deliveryFeePaisa: waterfall.deliveryFeePaisa,
            totalPaisa: waterfall.totalPaisa,
          })
          .returning();

        if (!insertedOrder) {
          throw new Error("Failed to insert order.");
        }

        const itemsToInsert = variantRows.map((row, idx) => {
          const breakdown = waterfall.lineBreakdowns[idx];
          if (
            !row.product_id ||
            !row.product_title_en ||
            !row.variant_title ||
            !row.sku ||
            row.price_paisa === null ||
            !breakdown
          ) {
            throw new Error("Incomplete variant snapshot during checkout.");
          }
          return {
            tenantId: validTenantId,
            orderId: insertedOrder.id,
            productId: row.product_id,
            variantId: row.variant_id,
            productTitleEn: row.product_title_en,
            productTitleBn: row.product_title_bn,
            variantTitle: row.variant_title,
            sku: row.sku,
            unitPricePaisa: row.price_paisa,
            qty: row.requested_qty,
            bundleDiscountPaisa: breakdown.bundleDiscountPaisa,
            lineTotalPaisa: breakdown.lineTotalPaisa,
          };
        });

        const insertedItems = await tx
          .insert(orderItems)
          .values(itemsToInsert)
          .returning();

        await tx.insert(orderEvents).values({
          tenantId: validTenantId,
          orderId: insertedOrder.id,
          actorType: "customer",
          actorUserId: null,
          eventType: "order_placed",
          metadataJson: {
            paymentMethod,
            ...(mfsDetails ? { mfsProvider: mfsDetails.mfsProvider } : {}),
            totalPaisa: waterfall.totalPaisa,
          },
        });

        if (couponRow && waterfall.coupon.status === "applied") {
          const updatedCouponRows = await tx
            .update(coupons)
            .set({
              usedCount: sql`${coupons.usedCount} + 1`,
              updatedAt: now,
            })
            .where(
              and(
                eq(coupons.tenantId, validTenantId),
                eq(coupons.id, couponRow.id),
                eq(coupons.isActive, true),
                sql`(${coupons.startsAt} IS NULL OR ${coupons.startsAt} <= ${now})`,
                sql`(${coupons.expiresAt} IS NULL OR ${coupons.expiresAt} > ${now})`,
                sql`(${coupons.maxUses} IS NULL OR ${coupons.usedCount} < ${coupons.maxUses})`,
                sql`${coupons.minOrderPaisa} <= ${waterfall.netMerchandisePaisa}`,
              ),
            )
            .returning({ id: coupons.id });

          if (updatedCouponRows.length === 0) {
            const [latestCoupon] = await tx
              .select()
              .from(coupons)
              .where(
                and(
                  eq(coupons.tenantId, validTenantId),
                  eq(coupons.id, couponRow.id),
                ),
              )
              .limit(1);

            if (
              latestCoupon &&
              latestCoupon.isActive &&
              (latestCoupon.startsAt === null ||
                latestCoupon.startsAt.getTime() <= now.getTime()) &&
              (latestCoupon.expiresAt === null ||
                latestCoupon.expiresAt.getTime() > now.getTime()) &&
              (latestCoupon.maxUses === null ||
                latestCoupon.usedCount < latestCoupon.maxUses) &&
              waterfall.netMerchandisePaisa < latestCoupon.minOrderPaisa
            ) {
              throw new StorefrontAppError(
                "MIN_ORDER_NOT_MET",
                "Minimum order amount not met for this coupon.",
                422,
                { minOrderPaisa: latestCoupon.minOrderPaisa },
              );
            }

            throw new StorefrontAppError(
              "INVALID_OR_UNAVAILABLE",
              "Coupon code is invalid or unavailable.",
              409,
            );
          }
        }

        return {
          created: true,
          order: insertedOrder,
          items: insertedItems,
          receiptToken,
        };
      },
      options.db ? { db: options.db } : undefined,
    );

  try {
    return await runCheckout();
  } catch (error: unknown) {
    const pgInfo = extractPgConstraintInfo(error);
    if (
      pgInfo.code === "23505" &&
      pgInfo.constraint === "orders_tenant_id_idempotency_key_unique"
    ) {
      return withTenant(
        validTenantId,
        async (tx) => {
          const matched = await resolveIdempotentOrderMatch(
            tx,
            validTenantId,
            parsedBase.idempotencyKey,
            payloadHash,
            options,
          );
          if (!matched) {
            throw error;
          }
          return matched;
        },
        options.db ? { db: options.db } : undefined,
      );
    }

    if (
      pgInfo.code === "23505" &&
      pgInfo.constraint === "orders_tenant_mfs_trx_unique"
    ) {
      throw new StorefrontAppError(
        "DUPLICATE_MFS_TRX_ID",
        "This Transaction ID has already been submitted for another active order.",
        409,
      );
    }

    throw error;
  }
}

export async function placeGuestCodOrder(
  tenantId: string,
  input: CodCheckoutRequest,
  options: PlaceGuestCodOrderOptions = {},
): Promise<PlaceGuestCodOrderResult> {
  const validTenantId = uuidSchema.parse(tenantId);
  const parsed = codCheckoutRequestSchema.parse(input);
  const deduplicatedLines = deduplicateCartLines(parsed.lines);
  const payloadHash = computeCanonicalCodPayloadHash({
    lines: deduplicatedLines,
    deliveryZone: parsed.deliveryZone,
    couponCode: parsed.couponCode,
    customerName: parsed.customerName,
    customerPhone: parsed.customerPhone,
    deliveryAddress: parsed.deliveryAddress,
    customerNote: parsed.customerNote,
  });

  return executeGuestOrderCheckout({
    validTenantId,
    paymentMethod: "cod",
    payloadHash,
    parsedBase: parsed,
    mfsDetails: null,
    options,
  });
}

export async function placeGuestManualMfsOrder(
  tenantId: string,
  input: MfsCheckoutRequest,
  options: PlaceGuestCodOrderOptions = {},
): Promise<PlaceGuestCodOrderResult> {
  const validTenantId = uuidSchema.parse(tenantId);
  const parsed = mfsCheckoutRequestSchema.parse(input);
  const deduplicatedLines = deduplicateCartLines(parsed.lines);
  const payloadHash = computeCanonicalMfsPayloadHash({
    paymentMethod: "manual_mfs",
    mfsProvider: parsed.mfsProvider,
    mfsTrxId: parsed.mfsTrxId,
    mfsSenderPhone: parsed.mfsSenderPhone,
    lines: deduplicatedLines,
    deliveryZone: parsed.deliveryZone,
    couponCode: parsed.couponCode,
    customerName: parsed.customerName,
    customerPhone: parsed.customerPhone,
    deliveryAddress: parsed.deliveryAddress,
    customerNote: parsed.customerNote,
  });

  return executeGuestOrderCheckout({
    validTenantId,
    paymentMethod: "manual_mfs",
    payloadHash,
    parsedBase: parsed,
    mfsDetails: {
      mfsProvider: parsed.mfsProvider,
      mfsTrxId: parsed.mfsTrxId,
      mfsSenderPhone: parsed.mfsSenderPhone,
    },
    options,
  });
}
