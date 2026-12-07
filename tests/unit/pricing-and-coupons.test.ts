import { describe, expect, it } from "vitest";
import {
  calculateVolumeBundleDiscountPaisa,
  validateCouponEligibility,
  type CouponCandidate,
  type VolumeBundleTier,
} from "@haatghor/shared";

describe("calculateVolumeBundleDiscountPaisa", () => {
  const tiers: VolumeBundleTier[] = [
    { minQty: 2, discountType: "fixed_paisa", discountValue: 20_000 }, // ৳200 off line total
    { minQty: 5, discountType: "percent_bps", discountValue: 1_500 }, // 15% off
  ];

  it("returns 0 when qty < 2 or no tier qualifies", () => {
    expect(calculateVolumeBundleDiscountPaisa(150_000, 1, tiers)).toBe(0);
    expect(calculateVolumeBundleDiscountPaisa(150_000, 0, tiers)).toBe(0);
    expect(calculateVolumeBundleDiscountPaisa(150_000, 3, [])).toBe(0);
  });

  it("subtracts fixed_paisa once off the bundle line total and floors at 0", () => {
    // 2 * ৳1500 = ৳3000 (300_000 paisa) -> -20_000 paisa once
    expect(calculateVolumeBundleDiscountPaisa(150_000, 2, tiers)).toBe(20_000);
    // 3 * ৳1500 = ৳4500 -> still 20_000 once
    expect(calculateVolumeBundleDiscountPaisa(150_000, 3, tiers)).toBe(20_000);
    // Fixed discount exceeding line total is capped to line total (0 final)
    expect(
      calculateVolumeBundleDiscountPaisa(5_000, 2, [
        { minQty: 2, discountType: "fixed_paisa", discountValue: 25_000 },
      ]),
    ).toBe(10_000);
  });

  it("resolves only the single highest qualifying tier and uses integer bps math", () => {
    // 5 * 10_000 = 50_000 -> tier minQty=5 (15% = 7_500 paisa) wins over minQty=2
    expect(calculateVolumeBundleDiscountPaisa(10_000, 5, tiers)).toBe(7_500);
    // Odd paisa floor check: 3 * 333 = 999 * 1000 / 10000 = 99.9 -> 99
    expect(
      calculateVolumeBundleDiscountPaisa(333, 3, [
        { minQty: 2, discountType: "percent_bps", discountValue: 1_000 },
      ]),
    ).toBe(99);
  });
});

describe("validateCouponEligibility", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  const baseCoupon: CouponCandidate = {
    isActive: true,
    discountType: "percent_bps",
    discountValue: 1_000, // 10%
    maxDiscountPaisa: 50_000, // cap ৳500
    minOrderPaisa: 100_000, // min ৳1000
    startsAt: new Date("2026-12-01T00:00:00Z"),
    expiresAt: new Date("2026-12-31T00:00:00Z"),
    maxUses: 100,
    usedCount: 5,
  };

  it("calculates percentage discount with maxDiscountPaisa cap", () => {
    // 10% of 200_000 = 20_000 (< 50_000 cap)
    expect(validateCouponEligibility(baseCoupon, 200_000, now)).toEqual({
      eligible: true,
      discountPaisa: 20_000,
    });
    // 10% of 1_000_000 = 100_000 -> capped at 50_000
    expect(validateCouponEligibility(baseCoupon, 1_000_000, now)).toEqual({
      eligible: true,
      discountPaisa: 50_000,
    });
  });

  it("caps fixed_paisa coupon at subtotalPaisa", () => {
    const fixedCoupon: CouponCandidate = {
      ...baseCoupon,
      discountType: "fixed_paisa",
      discountValue: 150_000,
      maxDiscountPaisa: null,
      minOrderPaisa: 50_000,
    };
    expect(validateCouponEligibility(fixedCoupon, 100_000, now)).toEqual({
      eligible: true,
      discountPaisa: 100_000,
    });
  });

  it("rejects inactive, not-started, expired, capped, and under-minimum orders", () => {
    expect(
      validateCouponEligibility({ ...baseCoupon, isActive: false }, 200_000, now),
    ).toEqual({ eligible: false, reason: "inactive" });

    expect(
      validateCouponEligibility(
        { ...baseCoupon, startsAt: new Date("2026-12-08T00:00:00Z") },
        200_000,
        now,
      ),
    ).toEqual({ eligible: false, reason: "not_started" });

    expect(
      validateCouponEligibility(
        { ...baseCoupon, expiresAt: now },
        200_000,
        now,
      ),
    ).toEqual({ eligible: false, reason: "expired" });

    expect(
      validateCouponEligibility(
        { ...baseCoupon, maxUses: 5, usedCount: 5 },
        200_000,
        now,
      ),
    ).toEqual({ eligible: false, reason: "usage_cap_reached" });

    expect(
      validateCouponEligibility(baseCoupon, 99_999, now),
    ).toEqual({ eligible: false, reason: "min_order_not_met" });
  });
});
