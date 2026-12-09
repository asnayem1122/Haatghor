import { z } from "zod";
import { DELIVERY_ZONES, type DeliveryZone } from "./catalog";
import { AppError } from "./errors";
import { paisaSchema, type Paisa } from "./money";
import {
  bdPhoneSchema,
  cartLineInputSchema,
  codCheckoutRequestSchema,
} from "./storefront";

export const PAYMENT_METHODS = ["cod", "manual_mfs", "byog_sslcommerz"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const GATEWAY_PROVIDERS = ["sslcommerz"] as const;
export type GatewayProvider = (typeof GATEWAY_PROVIDERS)[number];

export const MFS_PROVIDERS = ["bkash", "nagad", "rocket"] as const;
export type MfsProvider = (typeof MFS_PROVIDERS)[number];

export const MFS_ACCOUNT_TYPES = ["personal", "merchant", "agent"] as const;
export type MfsAccountType = (typeof MFS_ACCOUNT_TYPES)[number];

export const PAYMENT_STATUSES = [
  "unpaid",
  "pending_payment",
  "pending_verification",
  "paid",
  "rejected",
  "refunded",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "packed",
  "shipped",
  "delivered",
  "returned",
  "cancelled",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const COURIER_PROVIDERS = ["steadfast"] as const;
export type CourierProvider = (typeof COURIER_PROVIDERS)[number];

export const SHIPMENT_STATUSES = [
  "dispatching",
  "in_review",
  "pending",
  "in_transit",
  "partial_delivered",
  "hold",
  "delivered",
  "returned",
  "cancelled",
  "dispatch_failed",
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const ORDER_EVENT_ACTORS = [
  "customer",
  "merchant",
  "webhook",
  "system",
] as const;
export type OrderEventActor = (typeof ORDER_EVENT_ACTORS)[number];

export const MERCHANT_ROLES_LIST = ["owner", "manager", "packer"] as const;
export type OrderActorRole = (typeof MERCHANT_ROLES_LIST)[number];

export const MERCHANT_ORDER_TRANSITIONS = [
  "confirm",
  "verify_mfs",
  "reject_mfs",
  "pack",
  "cancel",
  "confirm_return",
  "mark_cod_paid",
  "mark_refunded",
] as const;
export type MerchantOrderTransitionAction =
  (typeof MERCHANT_ORDER_TRANSITIONS)[number];

export const MFS_TRX_ID_REGEX = /^[A-Z0-9]{6,32}$/;
export const MFS_OVERDUE_THRESHOLD_MINUTES = 120;
export const MAX_PENDING_BYOG_ORDERS_PER_PHONE = 3;
export const BYOG_RESERVATION_TTL_MINUTES = 20;

export const OUTBOX_EVENT_TYPES = [
  "domain.host_cache.invalidate",
  "payment.sslcommerz.reconcile",
] as const;
export type OutboxEventType = (typeof OUTBOX_EVENT_TYPES)[number];

export const OUTBOX_EVENT_STATUSES = [
  "pending",
  "processing",
  "completed",
  "dead_letter",
] as const;
export type OutboxEventStatus = (typeof OUTBOX_EVENT_STATUSES)[number];

export interface OutboxEventPayloadMap {
  "domain.host_cache.invalidate": {
    hostname: string;
    reason: "verified" | "deleted";
  };
  "payment.sslcommerz.reconcile": {
    orderId: string;
    gatewayTranId: string;
    valId: string;
  };
}

export function normalizeMfsTrxId(raw: string): string {
  return raw.trim().toUpperCase();
}

export const mfsTrxIdSchema = z
  .string()
  .transform((val) => normalizeMfsTrxId(val))
  .refine((val) => MFS_TRX_ID_REGEX.test(val), {
    message:
      "Transaction ID must be 6-32 alphanumeric characters (letters and digits only).",
  });

export const mfsCheckoutRequestSchema = codCheckoutRequestSchema.extend({
  lines: z.array(cartLineInputSchema).min(1).max(50),
  deliveryZone: z.enum(DELIVERY_ZONES),
  mfsProvider: z.enum(MFS_PROVIDERS),
  mfsTrxId: mfsTrxIdSchema,
  mfsSenderPhone: bdPhoneSchema,
});

export type MfsCheckoutRequest = z.infer<typeof mfsCheckoutRequestSchema>;

export const byogCheckoutRequestSchema = codCheckoutRequestSchema.extend({
  lines: z.array(cartLineInputSchema).min(1).max(50),
  deliveryZone: z.enum(DELIVERY_ZONES),
});

export type ByogCheckoutRequest = z.infer<typeof byogCheckoutRequestSchema>;

export const gatewayConfigUpsertSchema = z.object({
  provider: z.enum(GATEWAY_PROVIDERS).default("sslcommerz"),
  storeId: z.string().trim().min(3).max(128).optional(),
  storePasswd: z.string().trim().min(4).max(256).optional(),
  isSandbox: z.boolean().default(true),
  isActive: z.boolean().default(true),
});

export type GatewayConfigUpsertInput = z.infer<
  typeof gatewayConfigUpsertSchema
>;

export const domainCreateSchema = z.object({
  hostname: z.string().trim().toLowerCase().min(4).max(253),
});

export type DomainCreateInput = z.infer<typeof domainCreateSchema>;

export const paymentConfigUpsertSchema = z.object({
  provider: z.enum(MFS_PROVIDERS),
  accountNumber: bdPhoneSchema,
  accountType: z.enum(MFS_ACCOUNT_TYPES),
  instructionsEn: z.string().trim().max(500).default(""),
  instructionsBn: z.string().trim().max(500).default(""),
  isActive: z.boolean().default(true),
});

export type PaymentConfigUpsertInput = z.infer<
  typeof paymentConfigUpsertSchema
>;

export const courierConfigUpsertSchema = z.object({
  provider: z.enum(COURIER_PROVIDERS).default("steadfast"),
  apiKey: z.string().trim().min(8).max(256).optional(),
  secretKey: z.string().trim().min(8).max(256).optional(),
  webhookSecret: z.string().trim().min(16).max(256).optional(),
  isActive: z.boolean().default(true),
});

export type CourierConfigUpsertInput = z.infer<
  typeof courierConfigUpsertSchema
>;

export const orderFilterQuerySchema = z.object({
  orderStatus: z.enum(ORDER_STATUSES).optional(),
  paymentStatus: z.enum(PAYMENT_STATUSES).optional(),
  paymentMethod: z.enum(PAYMENT_METHODS).optional(),
  latePaymentOnly: z
    .union([
      z.boolean(),
      z.enum(["true", "false"]).transform((val) => val === "true"),
    ])
    .optional(),
  q: z.string().trim().max(80).optional().default(""),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  cursor: z.string().uuid().optional(),
});

export type OrderFilterQuery = z.infer<typeof orderFilterQuerySchema>;

const optionalReasonSchema = z.string().trim().max(300).optional();

export const orderTransitionRequestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("confirm"), reason: optionalReasonSchema }),
  z.object({ action: z.literal("verify_mfs"), reason: optionalReasonSchema }),
  z.object({ action: z.literal("reject_mfs"), reason: optionalReasonSchema }),
  z.object({ action: z.literal("pack"), reason: optionalReasonSchema }),
  z.object({ action: z.literal("cancel"), reason: optionalReasonSchema }),
  z.object({
    action: z.literal("confirm_return"),
    reason: optionalReasonSchema,
  }),
  z.object({
    action: z.literal("mark_cod_paid"),
    reason: optionalReasonSchema,
  }),
  z.object({
    action: z.literal("mark_refunded"),
    reason: optionalReasonSchema,
  }),
]);

export type OrderTransitionRequest = z.infer<
  typeof orderTransitionRequestSchema
>;

export interface ValidateOrderTransitionInput {
  action: MerchantOrderTransitionAction;
  role: OrderActorRole;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  restockedAt: Date | null;
  hasActiveShipment: boolean;
  reservationExpiresAt?: Date | null | undefined;
  now?: Date | undefined;
}

export interface ValidateOrderTransitionResult {
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  requiresRestock: boolean;
}

/**
 * Enforces Gate 4's RBAC and dual-axis `(payment_method, payment_status, order_status)`
 * invariants for merchant fulfillment transitions.
 */
export function validateOrderTransition(
  input: ValidateOrderTransitionInput,
): ValidateOrderTransitionResult {
  if (input.role === "packer" && input.action !== "pack") {
    throw new AppError(
      "FORBIDDEN",
      "Packer role is limited to marking confirmed orders as packed.",
      403,
    );
  }

  switch (input.action) {
    case "confirm": {
      if (input.paymentMethod !== "cod" || input.orderStatus !== "pending") {
        throw new AppError(
          "INVALID_ORDER_TRANSITION",
          "Only pending COD orders can be confirmed directly.",
          409,
        );
      }
      return {
        paymentStatus: input.paymentStatus,
        orderStatus: "confirmed",
        requiresRestock: false,
      };
    }

    case "verify_mfs": {
      if (
        input.paymentMethod !== "manual_mfs" ||
        input.paymentStatus !== "pending_verification" ||
        input.orderStatus !== "pending"
      ) {
        throw new AppError(
          "INVALID_ORDER_TRANSITION",
          "Only pending Manual MFS orders awaiting verification can be verified.",
          409,
        );
      }
      return {
        paymentStatus: "paid",
        orderStatus: "confirmed",
        requiresRestock: false,
      };
    }

    case "reject_mfs": {
      if (
        input.paymentMethod !== "manual_mfs" ||
        input.paymentStatus !== "pending_verification" ||
        input.orderStatus !== "pending"
      ) {
        throw new AppError(
          "INVALID_ORDER_TRANSITION",
          "Only pending Manual MFS orders awaiting verification can be rejected.",
          409,
        );
      }
      if (input.restockedAt !== null) {
        throw new AppError(
          "ORDER_ALREADY_RESTOCKED",
          "Order inventory has already been restocked.",
          409,
        );
      }
      return {
        paymentStatus: "rejected",
        orderStatus: "cancelled",
        requiresRestock: true,
      };
    }

    case "pack": {
      const paymentCleared =
        input.paymentMethod === "cod" || input.paymentStatus === "paid";
      if (input.orderStatus !== "confirmed" || !paymentCleared) {
        throw new AppError(
          "INVALID_ORDER_TRANSITION",
          "Order must be confirmed with cleared payment (COD or paid MFS) before packing.",
          409,
        );
      }
      return {
        paymentStatus: input.paymentStatus,
        orderStatus: "packed",
        requiresRestock: false,
      };
    }

    case "cancel": {
      if (input.paymentStatus === "pending_verification") {
        throw new AppError(
          "INVALID_ORDER_TRANSITION",
          "Unverified Manual MFS orders must be cancelled via Reject MFS & Restock.",
          409,
        );
      }
      if (
        input.paymentMethod === "byog_sslcommerz" &&
        input.paymentStatus === "pending_payment" &&
        input.reservationExpiresAt &&
        input.reservationExpiresAt.getTime() >
          (input.now ?? new Date()).getTime()
      ) {
        throw new AppError(
          "INVALID_ORDER_TRANSITION",
          "Cannot manually cancel an unpaid SSLCommerz order while its 20-minute payment reservation is still active.",
          409,
        );
      }
      if (
        input.orderStatus !== "pending" &&
        input.orderStatus !== "confirmed" &&
        input.orderStatus !== "packed"
      ) {
        throw new AppError(
          "INVALID_ORDER_TRANSITION",
          "Only pending, confirmed, or packed orders can be cancelled.",
          409,
        );
      }
      if (input.hasActiveShipment) {
        throw new AppError(
          "SHIPMENT_ALREADY_ACTIVE",
          "Cannot cancel an order while a courier shipment or dispatch lease is active.",
          409,
        );
      }
      if (input.restockedAt !== null) {
        throw new AppError(
          "ORDER_ALREADY_RESTOCKED",
          "Order inventory has already been restocked.",
          409,
        );
      }
      return {
        paymentStatus: input.paymentStatus,
        orderStatus: "cancelled",
        requiresRestock: true,
      };
    }

    case "confirm_return": {
      if (input.orderStatus !== "returned") {
        throw new AppError(
          "INVALID_ORDER_TRANSITION",
          "Only returned orders can confirm return restocking.",
          409,
        );
      }
      if (input.restockedAt !== null) {
        throw new AppError(
          "ORDER_ALREADY_RESTOCKED",
          "Order inventory has already been restocked.",
          409,
        );
      }
      return {
        paymentStatus: input.paymentStatus,
        orderStatus: "returned",
        requiresRestock: true,
      };
    }

    case "mark_cod_paid": {
      if (
        input.paymentMethod !== "cod" ||
        input.paymentStatus !== "unpaid" ||
        input.orderStatus !== "delivered"
      ) {
        throw new AppError(
          "INVALID_ORDER_TRANSITION",
          "Only delivered unpaid COD orders can be marked as paid.",
          409,
        );
      }
      return {
        paymentStatus: "paid",
        orderStatus: "delivered",
        requiresRestock: false,
      };
    }

    case "mark_refunded": {
      if (
        input.paymentMethod !== "byog_sslcommerz" ||
        input.paymentStatus !== "paid" ||
        (input.orderStatus !== "cancelled" && input.orderStatus !== "returned")
      ) {
        throw new AppError(
          "INVALID_ORDER_TRANSITION",
          "Only paid SSLCommerz orders that are cancelled or returned can be marked as refunded.",
          409,
        );
      }
      return {
        paymentStatus: "refunded",
        orderStatus: input.orderStatus,
        requiresRestock: false,
      };
    }
  }
}

const SHIPMENT_STATUS_RANK: Record<ShipmentStatus, number> = {
  dispatching: 0,
  dispatch_failed: 0,
  in_review: 1,
  pending: 2,
  in_transit: 3,
  hold: 3,
  partial_delivered: 4,
  delivered: 5,
  returned: 5,
  cancelled: 5,
};

const TERMINAL_SHIPMENT_STATUSES = new Set<ShipmentStatus>([
  "delivered",
  "returned",
  "cancelled",
]);

/**
 * Enforces monotonic shipment state progression across Steadfast webhooks and
 * tracking syncs. Terminal statuses (`delivered`, `returned`, `cancelled`) never
 * regress, while `in_transit` and `hold` (rank 3) may transition between each other.
 */
export function canAdvanceShipmentStatus(
  current: ShipmentStatus,
  next: ShipmentStatus,
): boolean {
  if (current === next) {
    return false;
  }
  if (TERMINAL_SHIPMENT_STATUSES.has(current)) {
    return false;
  }
  if (next === "dispatching" || next === "dispatch_failed") {
    return false;
  }
  if (current === "dispatching" || current === "dispatch_failed") {
    return true;
  }
  if (
    (current === "in_transit" && next === "hold") ||
    (current === "hold" && next === "in_transit")
  ) {
    return true;
  }
  return SHIPMENT_STATUS_RANK[next] > SHIPMENT_STATUS_RANK[current];
}

export function mapShipmentStatusToOrderStatus(
  nextShipmentStatus: ShipmentStatus,
  currentOrderStatus: OrderStatus,
): OrderStatus {
  switch (nextShipmentStatus) {
    case "delivered":
      return "delivered";
    case "returned":
      return "returned";
    case "cancelled":
      return "packed";
    case "in_review":
    case "pending":
    case "in_transit":
    case "hold":
    case "partial_delivered":
      return currentOrderStatus === "packed" ? "shipped" : currentOrderStatus;
    case "dispatching":
    case "dispatch_failed":
      return currentOrderStatus;
  }
}

/**
 * Computes Steadfast COD collection amount in integer paisa rounded to the
 * nearest whole Taka (`100` paisa). Only `unpaid` orders collect COD;
 * `paid`, `pending_payment`, `rejected`, and `refunded` orders collect `0`.
 */
export function computeCourierCodAmountPaisa(
  totalPaisa: number,
  paymentStatus: PaymentStatus,
): Paisa {
  const validTotal = paisaSchema.parse(totalPaisa);
  if (paymentStatus !== "unpaid") {
    return 0;
  }
  return Math.round(validTotal / 100) * 100;
}

export function maskMfsPhone(phone: string): string {
  const trimmed = phone.trim();
  if (trimmed.length < 7) {
    return "••••";
  }
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-4)}`;
}

export function maskMfsTrxId(trxId: string): string {
  const normalized = normalizeMfsTrxId(trxId);
  if (normalized.length <= 6) {
    return `••••${normalized.slice(-3)}`;
  }
  return `${normalized.slice(0, 3)}••••${normalized.slice(-3)}`;
}

export function isMfsVerificationOverdue(
  createdAt: Date,
  paymentStatus: PaymentStatus,
  orderStatus: OrderStatus,
  now: Date = new Date(),
): boolean {
  if (paymentStatus !== "pending_verification" || orderStatus !== "pending") {
    return false;
  }
  const ageMinutes = (now.getTime() - createdAt.getTime()) / (60 * 1000);
  return ageMinutes > MFS_OVERDUE_THRESHOLD_MINUTES;
}

export type OrderDeliveryZone = DeliveryZone;
