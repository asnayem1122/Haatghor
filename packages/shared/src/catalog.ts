import { z } from "zod";
import { paisaSchema, type Paisa } from "./money";
import { RESERVED_SUBDOMAINS, SLUG_REGEX } from "./routing";

export const THEME_PRESETS = [
  "editorial-minimal",
  "warm-craft",
  "bold-street",
  "beauty-soft",
] as const;
export type ThemePreset = (typeof THEME_PRESETS)[number];

export const STORE_LOCALES = ["en", "bn"] as const;
export type StoreLocale = (typeof STORE_LOCALES)[number];

export const DELIVERY_ZONES = [
  "inside_dhaka",
  "sub_dhaka",
  "outside_dhaka",
] as const;
export type DeliveryZone = (typeof DELIVERY_ZONES)[number];

export const DEFAULT_DELIVERY_FEES_PAISA: Record<DeliveryZone, Paisa> = {
  inside_dhaka: 7000,
  sub_dhaka: 10000,
  outside_dhaka: 13000,
};

export const PRODUCT_STATUSES = ["draft", "active", "archived"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const DISCOUNT_TYPES = ["fixed_paisa", "percent_bps"] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

export const CATEGORY_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;

export const storeSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(
    SLUG_REGEX,
    "Slug must be 3-63 lowercase alphanumeric characters or hyphens.",
  )
  .refine(
    (val) => !RESERVED_SUBDOMAINS.has(val),
    "Slug is reserved and cannot be used for a store.",
  );

export const accentHexSchema = z
  .string()
  .trim()
  .regex(HEX_COLOR_REGEX, "Accent color must be a 6-digit hex code.");

export const provisionStoreSchema = z.object({
  slug: storeSlugSchema,
  displayName: z.string().trim().min(2).max(80),
  tagline: z.string().trim().max(160).default(""),
  themePreset: z.enum(THEME_PRESETS).default("editorial-minimal"),
  accentHex: accentHexSchema.default("#0F172A"),
  defaultLocale: z.enum(STORE_LOCALES).default("en"),
});

export const BD_MOBILE_REGEX = /^01[3-9][0-9]{8}$/;

function normalizeOptionalBdMobile(raw: string): string {
  const compact = raw.replace(/[\s\-()]+/g, "");
  return compact.replace(/^\+?88(?=01)/, "");
}

const optionalSupportPhoneSchema = z
  .union([z.string(), z.null()])
  .transform((val) => {
    if (val === null) {
      return null;
    }
    const normalized = normalizeOptionalBdMobile(val);
    return normalized.length > 0 ? normalized : null;
  })
  .refine((val) => val === null || BD_MOBILE_REGEX.test(val), {
    message:
      "Support phone must be a valid 11-digit Bangladesh mobile number (e.g. 01711123456).",
  });

export const updateStoreProfileSchema = z.object({
  displayName: z.string().trim().min(2).max(80).optional(),
  tagline: z.string().trim().max(160).optional(),
  themePreset: z.enum(THEME_PRESETS).optional(),
  accentHex: accentHexSchema.optional(),
  defaultLocale: z.enum(STORE_LOCALES).optional(),
  supportPhone: optionalSupportPhoneSchema.optional(),
  storeAddress: z.string().trim().max(300).optional(),
});

export const deliveryRuleInputSchema = z.object({
  zone: z.enum(DELIVERY_ZONES),
  feePaisa: paisaSchema,
  freeShippingThresholdPaisa: paisaSchema.nullable().default(null),
});

export const slugIdentifierSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(100)
  .regex(
    CATEGORY_SLUG_REGEX,
    "Slug must contain lowercase alphanumeric segments separated by hyphens.",
  );

export const createCategorySchema = z.object({
  slug: slugIdentifierSchema,
  nameEn: z.string().trim().min(1).max(80),
  nameBn: z.string().trim().max(80).nullable().default(null),
  sortOrder: z.number().int().min(0).default(0),
});

export const updateCategorySchema = createCategorySchema.partial();

export const createProductSchema = z.object({
  categoryId: z.string().uuid(),
  slug: slugIdentifierSchema,
  titleEn: z.string().trim().min(1).max(160),
  titleBn: z.string().trim().max(160).nullable().default(null),
  searchKeywords: z.string().trim().max(240).default(""),
  descriptionEn: z.string().trim().max(5000).default(""),
  descriptionBn: z.string().trim().max(5000).default(""),
  status: z.enum(PRODUCT_STATUSES).default("draft"),
});

export const updateProductSchema = createProductSchema.partial();

export const variantOptionsSchema = z
  .object({
    color_hex: accentHexSchema.optional(),
  })
  .catchall(z.string().trim().max(64));

export const createVariantSchema = z
  .object({
    sku: z.string().trim().min(1).max(64),
    title: z.string().trim().min(1).max(120),
    optionsJson: variantOptionsSchema.default({}),
    pricePaisa: paisaSchema,
    compareAtPaisa: paisaSchema.nullable().default(null),
    stockQty: z.number().int().min(0).default(0),
  })
  .refine(
    (val) =>
      val.compareAtPaisa === null || val.compareAtPaisa >= val.pricePaisa,
    {
      message: "compareAtPaisa must be greater than or equal to pricePaisa.",
      path: ["compareAtPaisa"],
    },
  );

export const volumeBundleSchema = z
  .object({
    productId: z.string().uuid(),
    minQty: z.number().int().min(2),
    discountType: z.enum(DISCOUNT_TYPES),
    discountValue: z.number().int().positive(),
  })
  .refine(
    (val) =>
      val.discountType !== "percent_bps" || val.discountValue <= 10_000,
    {
      message: "percent_bps discountValue cannot exceed 10000 (100%).",
      path: ["discountValue"],
    },
  );

export const couponSchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .min(2)
      .max(32)
      .regex(/^[A-Z0-9_-]+$/, "Coupon code must be alphanumeric/hyphen/underscore."),
    discountType: z.enum(DISCOUNT_TYPES),
    discountValue: z.number().int().positive(),
    maxDiscountPaisa: z.number().int().positive().nullable().default(null),
    minOrderPaisa: paisaSchema.default(0),
    startsAt: z.coerce.date().nullable().default(null),
    expiresAt: z.coerce.date().nullable().default(null),
    maxUses: z.number().int().positive().nullable().default(null),
    isActive: z.boolean().default(true),
  })
  .refine(
    (val) =>
      val.discountType !== "percent_bps" || val.discountValue <= 10_000,
    {
      message: "percent_bps discountValue cannot exceed 10000 (100%).",
      path: ["discountValue"],
    },
  )
  .refine(
    (val) =>
      val.startsAt === null ||
      val.expiresAt === null ||
      val.expiresAt.getTime() > val.startsAt.getTime(),
    {
      message: "expiresAt must be after startsAt.",
      path: ["expiresAt"],
    },
  );

export const mediaPresignSchema = z.object({
  purpose: z.enum(["product", "logo"]),
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp", "image/avif"]),
  byteSize: z.number().int().min(1).max(5 * 1024 * 1024),
});

export const mediaConfirmSchema = z.discriminatedUnion("purpose", [
  z.object({
    purpose: z.literal("product"),
    storageKey: z.string().min(1),
    expectedMime: z.enum([
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/avif",
    ]),
    productId: z.string().uuid(),
    variantId: z.string().uuid().nullable().default(null),
    altText: z.string().trim().max(200).default(""),
    sortOrder: z.number().int().min(0).default(0),
  }),
  z.object({
    purpose: z.literal("logo"),
    storageKey: z.string().min(1),
    expectedMime: z.enum([
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/avif",
    ]),
  }),
]);

export interface VolumeBundleTier {
  minQty: number;
  discountType: DiscountType;
  discountValue: number;
}

/**
 * Computes the total line discount in integer paisa for `qty` units at `unitPricePaisa`.
 * Resolves the single highest qualifying tier (`minQty <= qty`).
 * `fixed_paisa` subtracts once off the line total (floored at 0 paisa).
 */
export function calculateVolumeBundleDiscountPaisa(
  unitPricePaisa: number,
  qty: number,
  bundles: readonly VolumeBundleTier[],
): Paisa {
  const validUnitPrice = paisaSchema.parse(unitPricePaisa);
  if (!Number.isInteger(qty) || qty < 0) {
    throw new RangeError("qty must be a non-negative integer.");
  }
  if (qty < 2 || validUnitPrice === 0 || bundles.length === 0) {
    return 0;
  }

  let bestTier: VolumeBundleTier | null = null;
  for (const tier of bundles) {
    if (tier.minQty <= qty) {
      if (!bestTier || tier.minQty > bestTier.minQty) {
        bestTier = tier;
      }
    }
  }

  if (!bestTier) {
    return 0;
  }

  const lineSubtotal = validUnitPrice * qty;
  if (bestTier.discountType === "fixed_paisa") {
    return Math.min(lineSubtotal, Math.max(0, bestTier.discountValue));
  }

  const rawPercentDiscount = Math.floor(
    (lineSubtotal * bestTier.discountValue) / 10_000,
  );
  return Math.min(lineSubtotal, Math.max(0, rawPercentDiscount));
}

export interface CouponCandidate {
  isActive: boolean;
  discountType: DiscountType;
  discountValue: number;
  maxDiscountPaisa: number | null;
  minOrderPaisa: number;
  startsAt: Date | null;
  expiresAt: Date | null;
  maxUses: number | null;
  usedCount: number;
}

export type CouponEligibilityResult =
  | { eligible: true; discountPaisa: Paisa }
  | {
      eligible: false;
      reason:
        | "inactive"
        | "not_started"
        | "expired"
        | "usage_cap_reached"
        | "min_order_not_met";
    };

/**
 * Pure coupon eligibility and discount calculator.
 */
export function validateCouponEligibility(
  coupon: CouponCandidate,
  subtotalPaisa: number,
  now: Date = new Date(),
): CouponEligibilityResult {
  const validSubtotal = paisaSchema.parse(subtotalPaisa);

  if (!coupon.isActive) {
    return { eligible: false, reason: "inactive" };
  }
  if (coupon.startsAt && now.getTime() < coupon.startsAt.getTime()) {
    return { eligible: false, reason: "not_started" };
  }
  if (coupon.expiresAt && now.getTime() >= coupon.expiresAt.getTime()) {
    return { eligible: false, reason: "expired" };
  }
  if (coupon.maxUses !== null && coupon.usedCount >= coupon.maxUses) {
    return { eligible: false, reason: "usage_cap_reached" };
  }
  if (validSubtotal < coupon.minOrderPaisa) {
    return { eligible: false, reason: "min_order_not_met" };
  }

  if (coupon.discountType === "fixed_paisa") {
    return {
      eligible: true,
      discountPaisa: Math.min(validSubtotal, Math.max(0, coupon.discountValue)),
    };
  }

  const rawDiscount = Math.floor(
    (validSubtotal * coupon.discountValue) / 10_000,
  );
  const capped =
    coupon.maxDiscountPaisa !== null
      ? Math.min(rawDiscount, coupon.maxDiscountPaisa)
      : rawDiscount;

  return {
    eligible: true,
    discountPaisa: Math.min(validSubtotal, Math.max(0, capped)),
  };
}
