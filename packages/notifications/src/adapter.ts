import "server-only";
import { maskMfsPhone } from "@haatghor/shared";

export type NotificationChannel = "sms" | "email";

export class NotificationError extends Error {
  readonly retryable: boolean;
  readonly statusCode?: number;
  readonly code: string;

  constructor(
    message: string,
    options: {
      retryable: boolean;
      statusCode?: number | undefined;
      code?: string | undefined;
      cause?: unknown;
    },
  ) {
    super(
      message,
      options.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = "NotificationError";
    this.retryable = options.retryable;
    if (options.statusCode !== undefined) {
      this.statusCode = options.statusCode;
    }
    this.code = options.code ?? "NOTIFICATION_ERROR";
  }
}

export interface SendSmsInput {
  toPhone: string;
  text: string;
  outboxEventId: string;
}

export interface SendSmsResult {
  providerMessageId?: string | undefined;
  csmsId: string;
  msisdn: string;
}

export interface SmsAdapter {
  sendSms(input: SendSmsInput): Promise<SendSmsResult>;
}

export interface SendEmailInput {
  toEmail: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
}

export interface SendEmailResult {
  providerMessageId?: string | undefined;
}

export interface EmailAdapter {
  sendEmail(input: SendEmailInput): Promise<SendEmailResult>;
}

/**
 * Derives a `<= 20` character alphanumeric `csms_id` from an outbox event UUID
 * for SSLWireless idempotency (`^[A-Za-z0-9]{1,20}$`).
 */
export function toSslWirelessCsmsId(outboxEventId: string): string {
  const alphanumeric = outboxEventId.replace(/[^A-Za-z0-9]/g, "");
  const csmsId = alphanumeric.slice(0, 20);
  if (!/^[A-Za-z0-9]{1,20}$/.test(csmsId)) {
    throw new NotificationError(
      "Cannot derive alphanumeric SSLWireless csms_id from outboxEventId.",
      {
        retryable: false,
        code: "INVALID_CSMS_ID",
      },
    );
  }
  return csmsId;
}

export function isRetryableHttpStatus(statusCode: number): boolean {
  return statusCode === 408 || statusCode === 429 || statusCode >= 500;
}

export function maskEmail(email: string): string {
  const trimmed = email.trim();
  const atIdx = trimmed.indexOf("@");
  if (atIdx <= 0) {
    return "••••";
  }
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  if (!domain) {
    return "••••";
  }
  const prefix = local.length <= 1 ? "•" : `${local.slice(0, 1)}•••`;
  return `${prefix}@${domain}`;
}

export function maskPhone(phone: string): string {
  return maskMfsPhone(phone);
}
