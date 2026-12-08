import { describe, expect, it } from "vitest";
import {
  AppError,
  canAdvanceShipmentStatus,
  computeCourierCodAmountPaisa,
  isMfsVerificationOverdue,
  mapShipmentStatusToOrderStatus,
  maskMfsPhone,
  maskMfsTrxId,
  mfsCheckoutRequestSchema,
  normalizeMfsTrxId,
  orderTransitionRequestSchema,
  paymentConfigUpsertSchema,
  updateStoreProfileSchema,
  validateOrderTransition,
} from "@haatghor/shared";

describe("Gate 4 shared orders, schemas, and state machine", () => {
  it("normalizes MFS TrxIDs and sender phones in checkout schema", () => {
    const parsed = mfsCheckoutRequestSchema.parse({
      lines: [{ variantId: "01950000-0000-7000-8000-000000000001", qty: 2 }],
      deliveryZone: "inside_dhaka",
      couponCode: " eid10 ",
      idempotencyKey: "01950000-0000-7000-8000-000000000002",
      customerName: "Tariqul Islam",
      customerPhone: "+8801711-223344",
      deliveryAddress: "House 12, Road 4, Dhanmondi, Dhaka",
      mfsProvider: "bkash",
      mfsTrxId: "  ab9x12cd  ",
      mfsSenderPhone: "8801812345678",
    });

    expect(parsed.customerPhone).toBe("01711223344");
    expect(parsed.mfsSenderPhone).toBe("01812345678");
    expect(parsed.mfsTrxId).toBe("AB9X12CD");
    expect(parsed.couponCode).toBe("EID10");
    expect(normalizeMfsTrxId(" trx99a ")).toBe("TRX99A");
  });

  it("normalizes optional supportPhone empty strings to null in updateStoreProfileSchema", () => {
    const cleared = updateStoreProfileSchema.parse({
      supportPhone: "   ",
      storeAddress: "Banani, Dhaka",
    });
    expect(cleared.supportPhone).toBeNull();
    expect(cleared.storeAddress).toBe("Banani, Dhaka");

    const valid = updateStoreProfileSchema.parse({
      supportPhone: "+8801911223344",
    });
    expect(valid.supportPhone).toBe("01911223344");
  });

  it("validates paymentConfigUpsertSchema and orderTransitionRequestSchema", () => {
    const pay = paymentConfigUpsertSchema.parse({
      provider: "nagad",
      accountNumber: "+8801711000101",
      accountType: "personal",
      instructionsEn: "Send Money",
      instructionsBn: "সেন্ড মানি",
    });
    expect(pay.accountNumber).toBe("01711000101");

    const transition = orderTransitionRequestSchema.parse({
      action: "reject_mfs",
      reason: "TrxID not found",
    });
    expect(transition.action).toBe("reject_mfs");
  });

  it("enforces dual-axis RBAC and preconditions in validateOrderTransition", () => {
    expect(
      validateOrderTransition({
        action: "verify_mfs",
        role: "manager",
        paymentMethod: "manual_mfs",
        paymentStatus: "pending_verification",
        orderStatus: "pending",
        restockedAt: null,
        hasActiveShipment: false,
      }),
    ).toEqual({
      paymentStatus: "paid",
      orderStatus: "confirmed",
      requiresRestock: false,
    });

    expect(() =>
      validateOrderTransition({
        action: "verify_mfs",
        role: "packer",
        paymentMethod: "manual_mfs",
        paymentStatus: "pending_verification",
        orderStatus: "pending",
        restockedAt: null,
        hasActiveShipment: false,
      }),
    ).toThrow(AppError);

    expect(() =>
      validateOrderTransition({
        action: "pack",
        role: "packer",
        paymentMethod: "manual_mfs",
        paymentStatus: "pending_verification",
        orderStatus: "confirmed",
        restockedAt: null,
        hasActiveShipment: false,
      }),
    ).toThrow(AppError);

    expect(
      validateOrderTransition({
        action: "pack",
        role: "packer",
        paymentMethod: "manual_mfs",
        paymentStatus: "paid",
        orderStatus: "confirmed",
        restockedAt: null,
        hasActiveShipment: false,
      }),
    ).toEqual({
      paymentStatus: "paid",
      orderStatus: "packed",
      requiresRestock: false,
    });

    expect(() =>
      validateOrderTransition({
        action: "cancel",
        role: "owner",
        paymentMethod: "manual_mfs",
        paymentStatus: "pending_verification",
        orderStatus: "pending",
        restockedAt: null,
        hasActiveShipment: false,
      }),
    ).toThrow("Reject MFS & Restock");

    expect(() =>
      validateOrderTransition({
        action: "cancel",
        role: "manager",
        paymentMethod: "cod",
        paymentStatus: "unpaid",
        orderStatus: "packed",
        restockedAt: null,
        hasActiveShipment: true,
      }),
    ).toThrow("active");

    expect(() =>
      validateOrderTransition({
        action: "confirm_return",
        role: "manager",
        paymentMethod: "cod",
        paymentStatus: "unpaid",
        orderStatus: "returned",
        restockedAt: new Date(),
        hasActiveShipment: false,
      }),
    ).toThrow("already been restocked");
  });

  it("enforces monotonic shipment DAG and order status mapping", () => {
    expect(canAdvanceShipmentStatus("dispatching", "in_review")).toBe(true);
    expect(canAdvanceShipmentStatus("in_review", "in_transit")).toBe(true);
    expect(canAdvanceShipmentStatus("in_transit", "hold")).toBe(true);
    expect(canAdvanceShipmentStatus("hold", "in_transit")).toBe(true);
    expect(canAdvanceShipmentStatus("in_transit", "in_review")).toBe(false);
    expect(canAdvanceShipmentStatus("delivered", "returned")).toBe(false);
    expect(canAdvanceShipmentStatus("cancelled", "delivered")).toBe(false);

    expect(mapShipmentStatusToOrderStatus("delivered", "shipped")).toBe(
      "delivered",
    );
    expect(mapShipmentStatusToOrderStatus("cancelled", "shipped")).toBe(
      "packed",
    );
    expect(mapShipmentStatusToOrderStatus("returned", "shipped")).toBe(
      "returned",
    );
    expect(mapShipmentStatusToOrderStatus("in_transit", "packed")).toBe(
      "shipped",
    );
  });

  it("computes courier COD amount in whole Taka (0 when paid) and masks MFS info", () => {
    expect(computeCourierCodAmountPaisa(125_000, "paid")).toBe(0);
    expect(computeCourierCodAmountPaisa(85_050, "unpaid")).toBe(85_100);
    expect(computeCourierCodAmountPaisa(85_049, "unpaid")).toBe(85_000);

    expect(maskMfsPhone("01712345678")).toBe("017••••5678");
    expect(maskMfsTrxId("9A7BC1234D")).toBe("9A7••••34D");

    const now = new Date("2026-12-08T12:00:00.000Z");
    const oldCreated = new Date("2026-12-08T09:50:00.000Z");
    const freshCreated = new Date("2026-12-08T11:30:00.000Z");
    expect(
      isMfsVerificationOverdue(oldCreated, "pending_verification", "pending", now),
    ).toBe(true);
    expect(
      isMfsVerificationOverdue(
        freshCreated,
        "pending_verification",
        "pending",
        now,
      ),
    ).toBe(false);
  });
});
