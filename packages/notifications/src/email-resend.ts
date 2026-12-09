import "server-only";
import { z } from "zod";
import {
  isRetryableHttpStatus,
  NotificationError,
  type EmailAdapter,
  type SendEmailInput,
  type SendEmailResult,
} from "./adapter";

const DEFAULT_EMAIL_TIMEOUT_MS = 8000;

const resendConfigSchema = z.object({
  apiBaseUrl: z.string().url(),
  apiKey: z.string().min(1),
  fromEmail: z.string().min(3),
  timeoutMs: z.number().int().positive().default(DEFAULT_EMAIL_TIMEOUT_MS),
});

export type ResendEmailConfig = z.input<typeof resendConfigSchema>;

const emailAddressSchema = z.string().trim().email();

const resendSuccessSchema = z.object({
  id: z.string().min(1).optional(),
});

export class ResendEmailAdapter implements EmailAdapter {
  private readonly apiBaseUrl: string;
  private readonly apiKey: string;
  private readonly fromEmail: string;
  private readonly timeoutMs: number;

  constructor(config: ResendEmailConfig) {
    const validated = resendConfigSchema.parse(config);
    this.apiBaseUrl = validated.apiBaseUrl.replace(/\/+$/, "");
    this.apiKey = validated.apiKey;
    this.fromEmail = validated.fromEmail.trim();
    this.timeoutMs = validated.timeoutMs;
  }

  async sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
    const parsedEmail = emailAddressSchema.safeParse(input.toEmail);
    if (!parsedEmail.success) {
      throw new NotificationError("Invalid recipient email address.", {
        retryable: false,
        code: "INVALID_EMAIL",
      });
    }

    const endpoint = `${this.apiBaseUrl}/emails`;
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "Idempotency-Key": input.idempotencyKey,
        },
        body: JSON.stringify({
          from: this.fromEmail,
          to: [parsedEmail.data],
          subject: input.subject,
          html: input.html,
          text: input.text,
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Network error sending email.";
      throw new NotificationError(`Resend request failed: ${message}`, {
        retryable: true,
        code: "EMAIL_NETWORK_ERROR",
        cause: error,
      });
    }

    if (!response.ok) {
      const retryable = isRetryableHttpStatus(response.status);
      throw new NotificationError(
        `Resend HTTP ${String(response.status)} error.`,
        {
          retryable,
          statusCode: response.status,
          code: retryable ? "EMAIL_HTTP_RETRYABLE" : "EMAIL_HTTP_REJECTED",
        },
      );
    }

    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch (error: unknown) {
      throw new NotificationError("Resend returned non-JSON 2xx response.", {
        retryable: true,
        statusCode: response.status,
        code: "EMAIL_INVALID_JSON",
        cause: error,
      });
    }

    const parsed = resendSuccessSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new NotificationError(
        "Resend response failed schema validation.",
        {
          retryable: true,
          statusCode: response.status,
          code: "EMAIL_INVALID_SCHEMA",
        },
      );
    }

    return {
      ...(parsed.data.id !== undefined
        ? { providerMessageId: parsed.data.id }
        : {}),
    };
  }
}
