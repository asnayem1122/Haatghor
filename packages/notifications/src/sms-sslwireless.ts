import "server-only";
import { z } from "zod";
import { normalizeBdMsisdnTo880 } from "@haatghor/shared";
import {
  isRetryableHttpStatus,
  NotificationError,
  toSslWirelessCsmsId,
  type SendSmsInput,
  type SendSmsResult,
  type SmsAdapter,
} from "./adapter";

const DEFAULT_SMS_TIMEOUT_MS = 8000;

const sslWirelessConfigSchema = z.object({
  apiBaseUrl: z.string().url(),
  apiKey: z.string().min(1),
  senderId: z.string().min(1),
  timeoutMs: z.number().int().positive().default(DEFAULT_SMS_TIMEOUT_MS),
});

export type SslWirelessConfig = z.input<typeof sslWirelessConfigSchema>;

const sslWirelessResponseSchema = z.object({
  status: z.string(),
  status_code: z.coerce.number().int(),
  error_message: z.string().optional(),
  smsinfo: z
    .array(
      z.object({
        reference_id: z.string().optional(),
        sms_status: z.string().optional(),
      }),
    )
    .optional(),
});

function isPermanentProviderCode(code: number): boolean {
  if (code >= 4000 && code < 5000) {
    return true;
  }
  return code >= 400 && code < 500 && code !== 408 && code !== 429;
}

export class SslWirelessSmsAdapter implements SmsAdapter {
  private readonly apiBaseUrl: string;
  private readonly apiKey: string;
  private readonly senderId: string;
  private readonly timeoutMs: number;

  constructor(config: SslWirelessConfig) {
    const validated = sslWirelessConfigSchema.parse(config);
    this.apiBaseUrl = validated.apiBaseUrl.replace(/\/+$/, "");
    this.apiKey = validated.apiKey;
    this.senderId = validated.senderId;
    this.timeoutMs = validated.timeoutMs;
  }

  async sendSms(input: SendSmsInput): Promise<SendSmsResult> {
    const msisdn = normalizeBdMsisdnTo880(input.toPhone);
    if (!msisdn) {
      throw new NotificationError(
        "Invalid Bangladesh mobile number for SSLWireless SMS.",
        {
          retryable: false,
          code: "INVALID_MSISDN",
        },
      );
    }

    const csmsId = toSslWirelessCsmsId(input.outboxEventId);
    const smsText = input.text.trim();
    if (!smsText) {
      throw new NotificationError("SMS text cannot be empty.", {
        retryable: false,
        code: "EMPTY_SMS_TEXT",
      });
    }

    const endpoint = `${this.apiBaseUrl}/api/v3/send-sms`;
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          api_token: this.apiKey,
          sid: this.senderId,
          msisdn,
          sms: smsText,
          csms_id: csmsId,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Network error sending SMS.";
      throw new NotificationError(`SSLWireless request failed: ${message}`, {
        retryable: true,
        code: "SMS_NETWORK_ERROR",
        cause: error,
      });
    }

    if (!response.ok) {
      const retryable = isRetryableHttpStatus(response.status);
      throw new NotificationError(
        `SSLWireless HTTP ${String(response.status)} error.`,
        {
          retryable,
          statusCode: response.status,
          code: retryable ? "SMS_HTTP_RETRYABLE" : "SMS_HTTP_REJECTED",
        },
      );
    }

    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch (error: unknown) {
      throw new NotificationError(
        "SSLWireless returned non-JSON 200 response.",
        {
          retryable: true,
          statusCode: response.status,
          code: "SMS_INVALID_JSON",
          cause: error,
        },
      );
    }

    const parsed = sslWirelessResponseSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new NotificationError(
        "SSLWireless response failed schema validation.",
        {
          retryable: true,
          statusCode: response.status,
          code: "SMS_INVALID_SCHEMA",
        },
      );
    }

    const { status, status_code: statusCode, error_message: errMsg } = parsed.data;
    if (status !== "SUCCESS" || statusCode !== 200) {
      const retryable = !isPermanentProviderCode(statusCode);
      throw new NotificationError(
        `SSLWireless rejected SMS (${status}/${String(statusCode)}): ${errMsg ?? "unknown error"}`,
        {
          retryable,
          statusCode,
          code: `SSLWIRELESS_${String(statusCode)}`,
        },
      );
    }

    const refId = parsed.data.smsinfo?.[0]?.reference_id;
    return {
      csmsId,
      msisdn,
      ...(refId !== undefined ? { providerMessageId: refId } : {}),
    };
  }
}
