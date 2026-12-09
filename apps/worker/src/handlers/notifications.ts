import { z } from "zod";
import {
  completeOutboxEvent,
  getOrderNotificationContext,
  getOwnerEmailForTenant,
  getPendingInvitationNotificationContext,
  type ClaimedOutboxEvent,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import {
  buildLatePaymentEmail,
  buildOrderPaymentRejectedSms,
  buildOrderPaymentVerifiedSms,
  buildOrderPlacedSms,
  buildOrderShippedSms,
  buildStaffInvitationEmail,
  maskEmail,
  maskPhone,
  ResendEmailAdapter,
  SslWirelessSmsAdapter,
  type EmailAdapter,
  type SmsAdapter,
} from "@haatghor/notifications";
import { normalizeBdMsisdnTo880 } from "@haatghor/shared";
import { loadWorkerEnv, type WorkerRuntimeEnv } from "../env";
import { logInfo, logWarn } from "../logger";
import type { WorkerMetricsRegistry } from "../metrics";

const orderNotificationPayloadSchema = z.object({
  orderId: z.string().uuid(),
  correlationId: z.string().optional(),
});

const staffInvitePayloadSchema = z.object({
  invitationId: z.string().min(1),
  correlationId: z.string().optional(),
});

export interface NotificationHandlerDeps {
  env?: WorkerRuntimeEnv | undefined;
  smsAdapter?: SmsAdapter | undefined;
  emailAdapter?: EmailAdapter | undefined;
  metrics?: WorkerMetricsRegistry | undefined;
}

async function completeDisabledChannel(
  event: ClaimedOutboxEvent,
  channel: "sms" | "email",
  metrics?: WorkerMetricsRegistry,
): Promise<{ status: "completed"; outcome: "disabled" }> {
  await withTenant(event.tenantId, (tx) =>
    completeOutboxEvent(tx, event.tenantId, event.id, event.leaseToken),
  );
  metrics?.recordOutboxProcessed(event.eventType, "disabled");
  logWarn("notification_channel_disabled", {
    channel,
    outboxEventId: event.id,
    tenantId: event.tenantId,
    eventType: event.eventType,
  });
  return { status: "completed", outcome: "disabled" };
}

async function completeNoopNotification(
  event: ClaimedOutboxEvent,
  reason: string,
  metrics?: WorkerMetricsRegistry,
): Promise<{ status: "completed"; outcome: "noop" }> {
  await withTenant(event.tenantId, (tx) =>
    completeOutboxEvent(tx, event.tenantId, event.id, event.leaseToken),
  );
  metrics?.recordOutboxProcessed(event.eventType, "noop");
  logWarn("notification_skipped_noop", {
    outboxEventId: event.id,
    tenantId: event.tenantId,
    eventType: event.eventType,
    reason,
  });
  return { status: "completed", outcome: "noop" };
}

function resolveSmsAdapter(
  env: WorkerRuntimeEnv,
  provided?: SmsAdapter,
): SmsAdapter | null {
  if (provided) {
    return provided;
  }
  if (!env.smsEnabled || !env.smsConfig) {
    return null;
  }
  return new SslWirelessSmsAdapter(env.smsConfig);
}

function resolveEmailAdapter(
  env: WorkerRuntimeEnv,
  provided?: EmailAdapter,
): EmailAdapter | null {
  if (provided) {
    return provided;
  }
  if (!env.emailEnabled || !env.emailConfig) {
    return null;
  }
  return new ResendEmailAdapter(env.emailConfig);
}

export type OrderSmsEventType =
  | "notification.order.placed"
  | "notification.order.payment_verified"
  | "notification.order.payment_rejected"
  | "notification.order.shipped";

function buildSmsForOrderEvent(
  eventType: OrderSmsEventType,
  ctx: NonNullable<Awaited<ReturnType<typeof getOrderNotificationContext>>>,
): string {
  switch (eventType) {
    case "notification.order.placed":
      return buildOrderPlacedSms({
        storeName: ctx.storeDisplayName,
        orderNumber: ctx.orderNumber,
        totalPaisa: ctx.totalPaisa,
      });
    case "notification.order.payment_verified":
      return buildOrderPaymentVerifiedSms({
        storeName: ctx.storeDisplayName,
        orderNumber: ctx.orderNumber,
      });
    case "notification.order.payment_rejected":
      return buildOrderPaymentRejectedSms({
        storeName: ctx.storeDisplayName,
        orderNumber: ctx.orderNumber,
      });
    case "notification.order.shipped":
      return buildOrderShippedSms({
        storeName: ctx.storeDisplayName,
        orderNumber: ctx.orderNumber,
        trackingCode: ctx.activeShipment?.trackingCode,
        consignmentId: ctx.activeShipment?.consignmentId,
      });
  }
}

export async function processOrderSmsNotification(
  event: ClaimedOutboxEvent,
  eventType: OrderSmsEventType,
  deps: NotificationHandlerDeps = {},
): Promise<{ status: "completed"; outcome: "completed" | "disabled" | "noop" }> {
  const runtimeEnv = deps.env ?? loadWorkerEnv();
  if (!runtimeEnv.smsEnabled && !deps.smsAdapter) {
    return completeDisabledChannel(event, "sms", deps.metrics);
  }
  const adapter = resolveSmsAdapter(runtimeEnv, deps.smsAdapter);
  if (!adapter) {
    return completeDisabledChannel(event, "sms", deps.metrics);
  }

  const payload = orderNotificationPayloadSchema.parse(event.payloadJson);
  const ctx = await withTenant(event.tenantId, (tx) =>
    getOrderNotificationContext(tx, event.tenantId, payload.orderId),
  );
  if (!ctx) {
    return completeNoopNotification(event, "order_not_found", deps.metrics);
  }

  if (!normalizeBdMsisdnTo880(ctx.customerPhone)) {
    return completeNoopNotification(event, "invalid_customer_phone", deps.metrics);
  }

  const text = buildSmsForOrderEvent(eventType, ctx);
  const result = await adapter.sendSms({
    toPhone: ctx.customerPhone,
    text,
    outboxEventId: event.id,
  });

  await withTenant(event.tenantId, (tx) =>
    completeOutboxEvent(tx, event.tenantId, event.id, event.leaseToken),
  );
  deps.metrics?.recordOutboxProcessed(event.eventType, "completed");

  logInfo("notification_sms_sent", {
    outboxEventId: event.id,
    tenantId: event.tenantId,
    eventType: event.eventType,
    orderId: payload.orderId,
    csmsId: result.csmsId,
    maskedPhone: maskPhone(ctx.customerPhone),
  });

  return { status: "completed", outcome: "completed" };
}

export async function processLatePaymentEmailNotification(
  event: ClaimedOutboxEvent,
  deps: NotificationHandlerDeps = {},
): Promise<{ status: "completed"; outcome: "completed" | "disabled" | "noop" }> {
  const runtimeEnv = deps.env ?? loadWorkerEnv();
  if (!runtimeEnv.emailEnabled && !deps.emailAdapter) {
    return completeDisabledChannel(event, "email", deps.metrics);
  }
  const adapter = resolveEmailAdapter(runtimeEnv, deps.emailAdapter);
  if (!adapter) {
    return completeDisabledChannel(event, "email", deps.metrics);
  }

  const payload = orderNotificationPayloadSchema.parse(event.payloadJson);
  const orderCtx = await withTenant(event.tenantId, (tx) =>
    getOrderNotificationContext(tx, event.tenantId, payload.orderId),
  );
  if (!orderCtx) {
    return completeNoopNotification(event, "order_not_found", deps.metrics);
  }

  const ownerCtx = await getOwnerEmailForTenant(event.tenantId);
  if (!ownerCtx || !ownerCtx.email.trim()) {
    return completeNoopNotification(event, "owner_email_missing", deps.metrics);
  }

  const emailContent = buildLatePaymentEmail({
    storeName: orderCtx.storeDisplayName,
    orderNumber: orderCtx.orderNumber,
    orderId: orderCtx.orderId,
    totalPaisa: orderCtx.totalPaisa,
    appBaseUrl: runtimeEnv.betterAuthBaseUrl,
  });

  await adapter.sendEmail({
    toEmail: ownerCtx.email,
    subject: emailContent.subject,
    html: emailContent.html,
    text: emailContent.text,
    idempotencyKey: event.id,
  });

  await withTenant(event.tenantId, (tx) =>
    completeOutboxEvent(tx, event.tenantId, event.id, event.leaseToken),
  );
  deps.metrics?.recordOutboxProcessed(event.eventType, "completed");

  logInfo("notification_late_payment_email_sent", {
    outboxEventId: event.id,
    tenantId: event.tenantId,
    orderId: payload.orderId,
    maskedEmail: maskEmail(ownerCtx.email),
  });

  return { status: "completed", outcome: "completed" };
}

export async function processStaffInviteEmailNotification(
  event: ClaimedOutboxEvent,
  deps: NotificationHandlerDeps = {},
): Promise<{ status: "completed"; outcome: "completed" | "disabled" | "noop" }> {
  const runtimeEnv = deps.env ?? loadWorkerEnv();
  if (!runtimeEnv.emailEnabled && !deps.emailAdapter) {
    return completeDisabledChannel(event, "email", deps.metrics);
  }
  const adapter = resolveEmailAdapter(runtimeEnv, deps.emailAdapter);
  if (!adapter) {
    return completeDisabledChannel(event, "email", deps.metrics);
  }

  const payload = staffInvitePayloadSchema.parse(event.payloadJson);
  const inviteCtx = await getPendingInvitationNotificationContext(
    event.tenantId,
    payload.invitationId,
  );
  if (!inviteCtx || !inviteCtx.email.trim()) {
    return completeNoopNotification(
      event,
      "invitation_missing_or_inactive",
      deps.metrics,
    );
  }

  const emailContent = buildStaffInvitationEmail({
    storeName: inviteCtx.storeDisplayName,
    role: inviteCtx.role,
    invitationId: inviteCtx.invitationId,
    baseUrl: runtimeEnv.betterAuthBaseUrl,
  });

  await adapter.sendEmail({
    toEmail: inviteCtx.email,
    subject: emailContent.subject,
    html: emailContent.html,
    text: emailContent.text,
    idempotencyKey: event.id,
  });

  await withTenant(event.tenantId, (tx) =>
    completeOutboxEvent(tx, event.tenantId, event.id, event.leaseToken),
  );
  deps.metrics?.recordOutboxProcessed(event.eventType, "completed");

  // Never log inviteUrl, tokens, or unmasked email.
  logInfo("notification_staff_invite_email_sent", {
    outboxEventId: event.id,
    tenantId: event.tenantId,
    invitationId: inviteCtx.invitationId,
    role: inviteCtx.role,
    maskedEmail: maskEmail(inviteCtx.email),
  });

  return { status: "completed", outcome: "completed" };
}
