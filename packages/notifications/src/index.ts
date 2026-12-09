import "server-only";

export { normalizeBdMsisdnTo880 } from "@haatghor/shared";
export {
  isRetryableHttpStatus,
  maskEmail,
  maskPhone,
  NotificationError,
  toSslWirelessCsmsId,
  type EmailAdapter,
  type NotificationChannel,
  type SendEmailInput,
  type SendEmailResult,
  type SendSmsInput,
  type SendSmsResult,
  type SmsAdapter,
} from "./adapter";
export {
  ResendEmailAdapter,
  type ResendEmailConfig,
} from "./email-resend";
export {
  SslWirelessSmsAdapter,
  type SslWirelessConfig,
} from "./sms-sslwireless";
export {
  buildLatePaymentEmail,
  buildOrderPaymentRejectedSms,
  buildOrderPaymentVerifiedSms,
  buildOrderPlacedSms,
  buildOrderShippedSms,
  buildStaffInvitationEmail,
  escapeHtml,
  MAX_SMS_GSM7_LENGTH,
  sanitizeGsm7Text,
  type EmailTemplateContent,
} from "./templates";
