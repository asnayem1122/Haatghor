import { describe, expect, it } from "vitest";
import {
  AppError,
  buildHostCacheKey,
  byogCheckoutRequestSchema,
  computeCourierCodAmountPaisa,
  domainCreateSchema,
  gatewayConfigUpsertSchema,
  HOST_CACHE_KEY_PREFIX,
  isRegisterableCustomDomain,
  isValidCustomDomain,
  orderFilterQuerySchema,
  orderTransitionRequestSchema,
  RESERVED_SUBDOMAINS,
  validateOrderTransition,
} from "@haatghor/shared";

describe("Gate 5 shared orders, state machine, and custom domain routing", () => {
  it("supports mark_refunded for owner/manager on cancelled or returned paid BYOG orders", () => {
    const onCancelled = validateOrderTransition({
      action: "mark_refunded",
      role: "manager",
      paymentMethod: "byog_sslcommerz",
      paymentStatus: "paid",
      orderStatus: "cancelled",
      restockedAt: new Date("2026-12-08T10:00:00.000Z"),
      hasActiveShipment: false,
    });
    expect(onCancelled).toEqual({
      paymentStatus: "refunded",
      orderStatus: "cancelled",
      requiresRestock: false,
    });

    const onReturned = validateOrderTransition({
      action: "mark_refunded",
      role: "owner",
      paymentMethod: "byog_sslcommerz",
      paymentStatus: "paid",
      orderStatus: "returned",
      restockedAt: new Date("2026-12-08T10:00:00.000Z"),
      hasActiveShipment: false,
    });
    expect(onReturned).toEqual({
      paymentStatus: "refunded",
      orderStatus: "returned",
      requiresRestock: false,
    });

    expect(() =>
      validateOrderTransition({
        action: "mark_refunded",
        role: "packer",
        paymentMethod: "byog_sslcommerz",
        paymentStatus: "paid",
        orderStatus: "cancelled",
        restockedAt: new Date(),
        hasActiveShipment: false,
      }),
    ).toThrow(AppError);

    expect(() =>
      validateOrderTransition({
        action: "mark_refunded",
        role: "owner",
        paymentMethod: "manual_mfs",
        paymentStatus: "paid",
        orderStatus: "cancelled",
        restockedAt: new Date(),
        hasActiveShipment: false,
      }),
    ).toThrow("paid SSLCommerz");

    expect(() =>
      validateOrderTransition({
        action: "mark_refunded",
        role: "owner",
        paymentMethod: "byog_sslcommerz",
        paymentStatus: "paid",
        orderStatus: "confirmed",
        restockedAt: null,
        hasActiveShipment: false,
      }),
    ).toThrow("cancelled or returned");
  });

  it("blocks manual cancel during active 20m BYOG reservation while keeping optional fields compatible", () => {
    const now = new Date("2026-12-08T12:00:00.000Z");
    const activeExpiry = new Date("2026-12-08T12:15:00.000Z");
    const expiredAt = new Date("2026-12-08T11:59:00.000Z");

    expect(() =>
      validateOrderTransition({
        action: "cancel",
        role: "owner",
        paymentMethod: "byog_sslcommerz",
        paymentStatus: "pending_payment",
        orderStatus: "pending",
        restockedAt: null,
        hasActiveShipment: false,
        reservationExpiresAt: activeExpiry,
        now,
      }),
    ).toThrow("20-minute payment reservation");

    expect(
      validateOrderTransition({
        action: "cancel",
        role: "owner",
        paymentMethod: "byog_sslcommerz",
        paymentStatus: "pending_payment",
        orderStatus: "pending",
        restockedAt: null,
        hasActiveShipment: false,
        reservationExpiresAt: expiredAt,
        now,
      }),
    ).toEqual({
      paymentStatus: "pending_payment",
      orderStatus: "cancelled",
      requiresRestock: true,
    });

    // Gate 4 compatibility when reservationExpiresAt and now are omitted
    expect(
      validateOrderTransition({
        action: "cancel",
        role: "manager",
        paymentMethod: "cod",
        paymentStatus: "unpaid",
        orderStatus: "pending",
        restockedAt: null,
        hasActiveShipment: false,
      }),
    ).toEqual({
      paymentStatus: "unpaid",
      orderStatus: "cancelled",
      requiresRestock: true,
    });
  });

  it("guards computeCourierCodAmountPaisa to 0 for non-unpaid payment statuses", () => {
    expect(computeCourierCodAmountPaisa(125_000, "unpaid")).toBe(125_000);
    expect(computeCourierCodAmountPaisa(125_000, "paid")).toBe(0);
    expect(computeCourierCodAmountPaisa(125_000, "pending_payment")).toBe(0);
    expect(computeCourierCodAmountPaisa(125_000, "pending_verification")).toBe(0);
    expect(computeCourierCodAmountPaisa(125_000, "rejected")).toBe(0);
    expect(computeCourierCodAmountPaisa(125_000, "refunded")).toBe(0);
  });

  it("validates BYOG, gateway config, domain create, and order filter schemas", () => {
    const byog = byogCheckoutRequestSchema.parse({
      lines: [{ variantId: "01950000-0000-7000-8000-000000000001", qty: 1 }],
      deliveryZone: "inside_dhaka",
      idempotencyKey: "01950000-0000-7000-8000-000000000002",
      customerName: "Sadia Rahman",
      customerPhone: "+8801711223344",
      deliveryAddress: "Banani, Dhaka",
    });
    expect(byog.customerPhone).toBe("01711223344");

    const partialGatewayUpdate = gatewayConfigUpsertSchema.parse({
      isSandbox: false,
      isActive: true,
    });
    expect(partialGatewayUpdate.provider).toBe("sslcommerz");
    expect(partialGatewayUpdate.storeId).toBeUndefined();
    expect(partialGatewayUpdate.storePasswd).toBeUndefined();

    const domain = domainCreateSchema.parse({ hostname: "  Shop.Example.COM " });
    expect(domain.hostname).toBe("shop.example.com");

    const filterFalse = orderFilterQuerySchema.parse({
      latePaymentOnly: "false",
    });
    expect(filterFalse.latePaymentOnly).toBe(false);

    const filterTrue = orderFilterQuerySchema.parse({
      latePaymentOnly: "true",
    });
    expect(filterTrue.latePaymentOnly).toBe(true);

    const transition = orderTransitionRequestSchema.parse({
      action: "mark_refunded",
      reason: "Refunded via SSLCommerz portal",
    });
    expect(transition.action).toBe("mark_refunded");
  });

  it("hardens custom domain validation, reserved subdomains, and shared host cache keys", () => {
    expect(HOST_CACHE_KEY_PREFIX).toBe("routing:host:");
    expect(buildHostCacheKey(" Shop.Example.COM ")).toBe(
      "routing:host:shop.example.com",
    );

    expect(RESERVED_SUBDOMAINS.has("shops")).toBe(true);
    expect(RESERVED_SUBDOMAINS.has("cname")).toBe(true);

    expect(isValidCustomDomain("shop.kalambrand.example")).toBe(true);
    expect(isValidCustomDomain("shop.localhost")).toBe(false);
    expect(isValidCustomDomain("shop.local")).toBe(false);
    expect(isValidCustomDomain("db.internal")).toBe(false);
    expect(isValidCustomDomain("shop.example.com:3000")).toBe(false);

    expect(
      isValidCustomDomain("haatghor.com.bd", "haatghor.com.bd"),
    ).toBe(false);
    expect(
      isValidCustomDomain("app.haatghor.com.bd", "haatghor.com.bd"),
    ).toBe(false);
    expect(
      isValidCustomDomain("rodela.haatghor.com.bd", "haatghor.com.bd"),
    ).toBe(false);
    expect(
      isRegisterableCustomDomain("shop.kalambrand.example", "haatghor.com.bd"),
    ).toBe(true);
    expect(
      isRegisterableCustomDomain("kalam.localhost", "localhost:3000"),
    ).toBe(false);
    expect(
      isRegisterableCustomDomain("shop.example.com:443", "localhost:3000"),
    ).toBe(false);
  });
});
