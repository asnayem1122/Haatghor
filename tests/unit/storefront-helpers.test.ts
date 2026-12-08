import { describe, expect, it } from "vitest";
import {
  bdPhoneSchema,
  computeStorefrontPricingWaterfall,
  formatBdtFromPaisa,
  getContrastingTextHex,
  normalizeBdPhone,
  pickLocalizedText,
  STOREFRONT_COPY,
} from "@haatghor/shared";
import { getPublicMediaUrl } from "@haatghor/storage";

describe("Gate 3A Shared Storefront & Storage Helpers", () => {
  it("formats BDT integer and decimal paisa in both en and bn locales", () => {
    expect(formatBdtFromPaisa(0)).toBe("৳0");
    expect(formatBdtFromPaisa(125_000)).toBe("৳1,250");
    expect(formatBdtFromPaisa(125_005)).toBe("৳1,250.05");
    expect(formatBdtFromPaisa(125_050, "en")).toBe("৳1,250.50");

    expect(formatBdtFromPaisa(0, "bn")).toBe("৳০");
    expect(formatBdtFromPaisa(125_000, "bn")).toBe("৳১,২৫০");
    expect(formatBdtFromPaisa(125_005, "bn")).toBe("৳১,২৫০.০৫");
    expect(formatBdtFromPaisa(125_050, "bn")).toBe("৳১,২৫০.৫০");
    expect(formatBdtFromPaisa(10_000_000, "bn")).toBe("৳১,০০,০০০");
  });

  it("normalizes Bangladesh mobile numbers across +880, 880, spaces, and hyphens", () => {
    expect(normalizeBdPhone("+880 1711-123456")).toBe("01711123456");
    expect(normalizeBdPhone("8801812345678")).toBe("01812345678");
    expect(normalizeBdPhone("+88 01912-345-678")).toBe("01912345678");
    expect(normalizeBdPhone("01311 223344")).toBe("01311223344");

    expect(bdPhoneSchema.parse("+8801711-123456")).toBe("01711123456");
    expect(() => bdPhoneSchema.parse("01211123456")).toThrow();
    expect(() => bdPhoneSchema.parse("0171112345")).toThrow();
  });

  it("picks WCAG-contrasting foreground hex (#16211D or #FFFFFF)", () => {
    expect(getContrastingTextHex("#0F172A")).toBe("#FFFFFF");
    expect(getContrastingTextHex("#9A3412")).toBe("#FFFFFF");
    expect(getContrastingTextHex("#BE185D")).toBe("#FFFFFF");
    expect(getContrastingTextHex("#F0A93B")).toBe("#16211D");
    expect(getContrastingTextHex("#FAF7F2")).toBe("#16211D");
  });

  it("falls back to English text when Bangla text is null, empty, or whitespace", () => {
    expect(pickLocalizedText("en", "Handloom Panjabi", "হ্যান্ডলুম পাঞ্জাবি")).toBe(
      "Handloom Panjabi",
    );
    expect(pickLocalizedText("bn", "Handloom Panjabi", "হ্যান্ডলুম পাঞ্জাবি")).toBe(
      "হ্যান্ডলুম পাঞ্জাবি",
    );
    expect(pickLocalizedText("bn", "Handloom Panjabi", null)).toBe(
      "Handloom Panjabi",
    );
    expect(pickLocalizedText("bn", "Handloom Panjabi", "   ")).toBe(
      "Handloom Panjabi",
    );
    expect(STOREFRONT_COPY.en.nav.cart).toBe("Cart");
    expect(STOREFRONT_COPY.bn.nav.cart).toBe("কার্ট");
  });

  it("computes the locked post-coupon free-shipping pricing waterfall", () => {
    const now = new Date("2026-12-08T12:00:00Z");
    const variantA = "01950000-0000-7000-8000-000000000001";
    const variantB = "01950000-0000-7000-8000-000000000002";

    // Line A: 2 * 100_000 = 200_000, bundle -20_000 => 180_000
    // Line B: 0 effectiveQty (unavailable) => 0
    // Coupon: 10% off 180_000 = 18_000 => discountedMerchandise = 162_000
    // Free shipping threshold = 170_000 -> post-coupon 162_000 < 170_000 -> delivery fee applies!
    const result = computeStorefrontPricingWaterfall({
      lines: [
        {
          variantId: variantA,
          unitPricePaisa: 100_000,
          effectiveQty: 2,
          bundles: [
            { minQty: 2, discountType: "fixed_paisa", discountValue: 20_000 },
          ],
        },
        {
          variantId: variantB,
          unitPricePaisa: 50_000,
          effectiveQty: 0,
          bundles: [],
        },
      ],
      deliveryRule: {
        feePaisa: 7_000,
        freeShippingThresholdPaisa: 170_000,
      },
      requestedCouponCode: "eid10",
      coupon: {
        code: "EID10",
        isActive: true,
        discountType: "percent_bps",
        discountValue: 1_000,
        maxDiscountPaisa: 50_000,
        minOrderPaisa: 100_000,
        startsAt: null,
        expiresAt: null,
        maxUses: 10,
        usedCount: 0,
      },
      now,
    });

    expect(result.rawSubtotalPaisa).toBe(200_000);
    expect(result.bundleDiscountPaisa).toBe(20_000);
    expect(result.netMerchandisePaisa).toBe(180_000);
    expect(result.couponDiscountPaisa).toBe(18_000);
    expect(result.discountedMerchandisePaisa).toBe(162_000);
    expect(result.freeShipping).toBe(false);
    expect(result.deliveryFeePaisa).toBe(7_000);
    expect(result.amountToFreeShippingPaisa).toBe(8_000);
    expect(result.totalPaisa).toBe(169_000);
    expect(result.coupon).toEqual({
      status: "applied",
      code: "EID10",
      discountPaisa: 18_000,
    });

    // When discountedMerchandise >= threshold (170_000), free shipping triggers
    const freeShipResult = computeStorefrontPricingWaterfall({
      lines: [
        {
          variantId: variantA,
          unitPricePaisa: 100_000,
          effectiveQty: 2,
          bundles: [],
        },
      ],
      deliveryRule: {
        feePaisa: 7_000,
        freeShippingThresholdPaisa: 170_000,
      },
      requestedCouponCode: "EID10",
      coupon: {
        code: "EID10",
        isActive: true,
        discountType: "percent_bps",
        discountValue: 1_000,
        maxDiscountPaisa: 50_000,
        minOrderPaisa: 100_000,
        startsAt: null,
        expiresAt: null,
        maxUses: 10,
        usedCount: 0,
      },
      now,
    });

    expect(freeShipResult.discountedMerchandisePaisa).toBe(180_000);
    expect(freeShipResult.freeShipping).toBe(true);
    expect(freeShipResult.deliveryFeePaisa).toBe(0);
    expect(freeShipResult.amountToFreeShippingPaisa).toBe(0);
    expect(freeShipResult.totalPaisa).toBe(180_000);

    // MIN_ORDER_NOT_MET vs INVALID_OR_UNAVAILABLE (anti-enumeration)
    const minNotMet = computeStorefrontPricingWaterfall({
      lines: [
        {
          variantId: variantA,
          unitPricePaisa: 80_000,
          effectiveQty: 1,
          bundles: [],
        },
      ],
      deliveryRule: { feePaisa: 7_000, freeShippingThresholdPaisa: null },
      requestedCouponCode: "EID10",
      coupon: {
        code: "EID10",
        isActive: true,
        discountType: "percent_bps",
        discountValue: 1_000,
        maxDiscountPaisa: null,
        minOrderPaisa: 100_000,
        startsAt: null,
        expiresAt: null,
        maxUses: 1,
        usedCount: 0,
      },
      now,
    });
    expect(minNotMet.coupon).toEqual({
      status: "MIN_ORDER_NOT_MET",
      code: "EID10",
      discountPaisa: 0,
      minOrderPaisa: 100_000,
    });

    const exhausted = computeStorefrontPricingWaterfall({
      lines: [
        {
          variantId: variantA,
          unitPricePaisa: 80_000,
          effectiveQty: 1,
          bundles: [],
        },
      ],
      deliveryRule: { feePaisa: 7_000, freeShippingThresholdPaisa: null },
      requestedCouponCode: "EID10",
      coupon: {
        code: "EID10",
        isActive: true,
        discountType: "percent_bps",
        discountValue: 1_000,
        maxDiscountPaisa: null,
        minOrderPaisa: 100_000,
        startsAt: null,
        expiresAt: null,
        maxUses: 1,
        usedCount: 1,
      },
      now,
    });
    expect(exhausted.coupon).toEqual({
      status: "INVALID_OR_UNAVAILABLE",
      code: "EID10",
      discountPaisa: 0,
    });
  });

  it("resolves getPublicMediaUrl without S3 write credentials", () => {
    const prevBase = process.env.S3_PUBLIC_BASE_URL;
    const prevAccess = process.env.S3_ACCESS_KEY;
    const prevSecret = process.env.S3_SECRET_KEY;
    const prevEndpoint = process.env.S3_ENDPOINT;
    const prevBucket = process.env.S3_BUCKET;

    try {
      delete process.env.S3_ACCESS_KEY;
      delete process.env.S3_SECRET_KEY;
      delete process.env.S3_ENDPOINT;
      delete process.env.S3_BUCKET;
      process.env.S3_PUBLIC_BASE_URL = "https://cdn.haatghor.example/media/";

      expect(getPublicMediaUrl(null)).toBeNull();
      expect(getPublicMediaUrl("   ")).toBeNull();
      expect(getPublicMediaUrl("/tenants/t1/products/img.webp")).toBe(
        "https://cdn.haatghor.example/media/tenants/t1/products/img.webp",
      );
      expect(
        getPublicMediaUrl("tenants/t1/logo.png", "http://localhost:9000/bucket/"),
      ).toBe("http://localhost:9000/bucket/tenants/t1/logo.png");

      delete process.env.S3_PUBLIC_BASE_URL;
      expect(getPublicMediaUrl("tenants/t1/logo.png")).toBeNull();
    } finally {
      if (prevBase !== undefined) process.env.S3_PUBLIC_BASE_URL = prevBase;
      else delete process.env.S3_PUBLIC_BASE_URL;
      if (prevAccess !== undefined) process.env.S3_ACCESS_KEY = prevAccess;
      else delete process.env.S3_ACCESS_KEY;
      if (prevSecret !== undefined) process.env.S3_SECRET_KEY = prevSecret;
      else delete process.env.S3_SECRET_KEY;
      if (prevEndpoint !== undefined) process.env.S3_ENDPOINT = prevEndpoint;
      else delete process.env.S3_ENDPOINT;
      if (prevBucket !== undefined) process.env.S3_BUCKET = prevBucket;
      else delete process.env.S3_BUCKET;
    }
  });
});
