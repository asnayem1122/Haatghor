import { z } from "zod";

export const MEDIA_STATUSES = ["raw", "optimized", "failed"] as const;
export type MediaStatus = (typeof MEDIA_STATUSES)[number];
export const mediaStatusSchema = z.enum(MEDIA_STATUSES);

export const OUTBOX_EVENT_TYPES = [
  "domain.host_cache.invalidate",
  "payment.sslcommerz.reconcile",
  "media.product.optimize",
  "notification.order.placed",
  "notification.order.payment_verified",
  "notification.order.payment_rejected",
  "notification.order.shipped",
  "notification.order.late_payment_flagged",
  "notification.staff.invitation_created",
] as const;
export type OutboxEventType = (typeof OUTBOX_EVENT_TYPES)[number];

export const OUTBOX_MEDIA_EVENT_TYPES = ["media.product.optimize"] as const;
export type OutboxMediaEventType = (typeof OUTBOX_MEDIA_EVENT_TYPES)[number];

export const OUTBOX_STANDARD_EVENT_TYPES = [
  "domain.host_cache.invalidate",
  "payment.sslcommerz.reconcile",
  "notification.order.placed",
  "notification.order.payment_verified",
  "notification.order.payment_rejected",
  "notification.order.shipped",
  "notification.order.late_payment_flagged",
  "notification.staff.invitation_created",
] as const;
export type OutboxStandardEventType =
  (typeof OUTBOX_STANDARD_EVENT_TYPES)[number];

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
  "media.product.optimize": {
    mediaId: string;
    rawStorageKey: string;
    correlationId?: string;
  };
  "notification.order.placed": {
    orderId: string;
    correlationId?: string;
  };
  "notification.order.payment_verified": {
    orderId: string;
    correlationId?: string;
  };
  "notification.order.payment_rejected": {
    orderId: string;
    correlationId?: string;
  };
  "notification.order.shipped": {
    orderId: string;
    correlationId?: string;
  };
  "notification.order.late_payment_flagged": {
    orderId: string;
    correlationId?: string;
  };
  "notification.staff.invitation_created": {
    invitationId: string;
    correlationId?: string;
  };
}

export function buildMediaOptimizeDedupeKey(mediaId: string): string {
  return `media:optimize:${mediaId}`;
}

export function buildOrderPlacedNotificationDedupeKey(orderId: string): string {
  return `notify:order_placed:${orderId}`;
}

export function buildPaymentVerifiedNotificationDedupeKey(
  orderId: string,
): string {
  return `notify:payment_verified:${orderId}`;
}

export function buildPaymentRejectedNotificationDedupeKey(
  orderId: string,
): string {
  return `notify:payment_rejected:${orderId}`;
}

export function buildOrderShippedNotificationDedupeKey(orderId: string): string {
  return `notify:order_shipped:${orderId}`;
}

export function buildLatePaymentNotificationDedupeKey(orderId: string): string {
  return `notify:late_payment:${orderId}`;
}

export function buildStaffInviteNotificationDedupeKey(
  invitationId: string,
): string {
  return `notify:staff_invite:${invitationId}`;
}
