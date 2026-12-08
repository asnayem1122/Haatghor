import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { AppError, type ShipmentStatus } from "@haatghor/shared";
import type {
  ConsignmentResult,
  CourierAdapter,
  CourierCredentials,
  CreateConsignmentInput,
  TrackingLookupQuery,
  TrackingStatusResult,
  WebhookVerificationResult,
} from "./adapter";

const DEFAULT_STEADFAST_BASE_URL = "https://portal.packzy.com/api/v1";
const DEFAULT_REQUEST_TIMEOUT_MS = 8000;

export class CourierApiError extends AppError {
  public readonly isClientRejection: boolean;
  public readonly retryable: boolean;

  public constructor(
    message: string,
    options: {
      statusCode?: number;
      isClientRejection: boolean;
      retryable: boolean;
    },
  ) {
    super("COURIER_UPSTREAM_ERROR", message, options.statusCode ?? 502);
    this.name = "CourierApiError";
    this.isClientRejection = options.isClientRejection;
    this.retryable = options.retryable;
  }
}

export function mapSteadfastStatus(rawStatus: string): ShipmentStatus {
  const normalized = rawStatus.trim().toLowerCase();
  switch (normalized) {
    case "in_review":
      return "in_review";
    case "pending":
      return "pending";
    case "hold":
      return "hold";
    case "partial_delivered":
    case "partial_delivered_approval_pending":
      return "partial_delivered";
    case "delivered":
      return "delivered";
    case "delivered_approval_pending":
    case "cancelled_approval_pending":
    case "in_transit":
    case "unknown":
      return "in_transit";
    case "cancelled":
      return "cancelled";
    case "returned":
      return "returned";
    default:
      return "in_transit";
  }
}

const createOrderResponseSchema = z.object({
  status: z.number().optional(),
  message: z.string().optional(),
  consignment: z
    .object({
      consignment_id: z.union([z.number(), z.string()]),
      tracking_code: z.string().min(1),
      status: z.string().optional(),
      invoice: z.string().optional(),
    })
    .optional(),
});

const trackingResponseSchema = z.object({
  status: z.number().optional(),
  delivery_status: z.string().optional(),
  consignment_id: z.union([z.number(), z.string()]).optional(),
  tracking_code: z.string().optional(),
  consignment: z
    .object({
      consignment_id: z.union([z.number(), z.string()]).optional(),
      tracking_code: z.string().optional(),
      status: z.string().optional(),
    })
    .optional(),
});

const webhookPayloadSchema = z.object({
  notification_type: z.string().optional(),
  consignment_id: z.union([z.number(), z.string()]).optional(),
  invoice: z.string().trim().min(1).optional(),
  status: z.string().trim().min(1),
  tracking_message: z.string().optional(),
  updated_at: z.string().optional(),
});

function readAuthorizationHeader(
  headers: Headers | Record<string, string | string[] | undefined>,
): string | null {
  if (headers instanceof Headers) {
    return headers.get("authorization");
  }
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "authorization") {
      if (typeof value === "string") {
        return value;
      }
      if (Array.isArray(value) && value.length > 0) {
        return value[0] ?? null;
      }
    }
  }
  return null;
}

function extractBearerToken(authorizationHeader: string | null): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  const token = match?.[1]?.trim();
  return token && token.length > 0 ? token : null;
}

function resolveSteadfastBaseUrl(explicitBaseUrl?: string): string {
  const raw =
    explicitBaseUrl?.trim() ||
    process.env.STEADFAST_API_BASE_URL?.trim() ||
    DEFAULT_STEADFAST_BASE_URL;
  return raw.replace(/\/+$/, "");
}

export interface SteadfastAdapterOptions {
  baseUrl?: string;
  timeoutMs?: number;
}

export class SteadfastCourierAdapter implements CourierAdapter {
  public readonly provider = "steadfast" as const;
  private readonly explicitBaseUrl: string | undefined;
  private readonly timeoutMs: number;

  public constructor(options?: SteadfastAdapterOptions) {
    this.explicitBaseUrl = options?.baseUrl;
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  public async createConsignment(
    credentials: CourierCredentials,
    input: CreateConsignmentInput,
  ): Promise<ConsignmentResult> {
    const baseUrl = resolveSteadfastBaseUrl(this.explicitBaseUrl);
    const body = {
      invoice: input.invoice,
      recipient_name: input.recipientName,
      recipient_phone: input.recipientPhone,
      recipient_address: input.recipientAddress,
      cod_amount: Math.max(0, Math.round(input.codAmountBdt)),
      ...(input.note ? { note: input.note } : {}),
    };

    const { httpStatus, payload } = await this.fetchJson(
      `${baseUrl}/create_order`,
      {
        method: "POST",
        headers: {
          "Api-Key": credentials.apiKey,
          "Secret-Key": credentials.secretKey,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
      },
    );

    if (httpStatus >= 400 && httpStatus < 500) {
      throw new CourierApiError(
        `Steadfast rejected consignment request (${String(httpStatus)}).`,
        { statusCode: 422, isClientRejection: true, retryable: false },
      );
    }
    if (httpStatus >= 500) {
      throw new CourierApiError(
        `Steadfast returned server error (${String(httpStatus)}).`,
        { statusCode: 502, isClientRejection: false, retryable: true },
      );
    }

    const parsed = createOrderResponseSchema.safeParse(payload);
    if (!parsed.success || !parsed.data.consignment) {
      const apiStatus =
        typeof payload.status === "number" ? payload.status : null;
      const isClient = apiStatus !== null && apiStatus >= 400 && apiStatus < 500;
      throw new CourierApiError(
        typeof payload.message === "string"
          ? payload.message
          : "Steadfast response did not include a consignment.",
        {
          statusCode: isClient ? 422 : 502,
          isClientRejection: isClient,
          retryable: !isClient,
        },
      );
    }

    const consignment = parsed.data.consignment;
    return {
      consignmentId: String(consignment.consignment_id),
      trackingCode: consignment.tracking_code,
      status: mapSteadfastStatus(consignment.status ?? "in_review"),
      rawPayload: payload,
    };
  }

  public async getTrackingStatus(
    credentials: CourierCredentials,
    query: TrackingLookupQuery,
  ): Promise<TrackingStatusResult> {
    const baseUrl = resolveSteadfastBaseUrl(this.explicitBaseUrl);
    const path =
      query.kind === "invoice"
        ? `/status_by_invoice/${encodeURIComponent(query.invoice)}`
        : `/status_by_cid/${encodeURIComponent(query.consignmentId)}`;

    const { httpStatus, payload } = await this.fetchJson(`${baseUrl}${path}`, {
      method: "GET",
      headers: {
        "Api-Key": credentials.apiKey,
        "Secret-Key": credentials.secretKey,
        Accept: "application/json",
      },
    });

    if (httpStatus === 404 || payload.status === 404) {
      return { found: false };
    }
    if (httpStatus >= 400 && httpStatus < 500) {
      throw new CourierApiError(
        `Steadfast tracking query rejected (${String(httpStatus)}).`,
        { statusCode: 422, isClientRejection: true, retryable: false },
      );
    }
    if (httpStatus >= 500) {
      throw new CourierApiError(
        `Steadfast tracking query failed (${String(httpStatus)}).`,
        { statusCode: 502, isClientRejection: false, retryable: true },
      );
    }

    const parsed = trackingResponseSchema.safeParse(payload);
    if (!parsed.success) {
      throw new CourierApiError("Invalid Steadfast tracking response shape.", {
        statusCode: 502,
        isClientRejection: false,
        retryable: true,
      });
    }

    const rawStatus =
      parsed.data.delivery_status ?? parsed.data.consignment?.status;
    if (!rawStatus) {
      return { found: false };
    }

    const consignmentIdRaw =
      parsed.data.consignment?.consignment_id ?? parsed.data.consignment_id;
    const trackingCode =
      parsed.data.consignment?.tracking_code ??
      parsed.data.tracking_code ??
      null;

    return {
      found: true,
      consignmentId:
        consignmentIdRaw !== undefined ? String(consignmentIdRaw) : null,
      trackingCode,
      status: mapSteadfastStatus(rawStatus),
      rawStatus,
      rawPayload: payload,
    };
  }

  public verifyWebhook(
    headers: Headers | Record<string, string | string[] | undefined>,
    rawBody: string,
    expectedSecretHash: string,
  ): WebhookVerificationResult {
    const token = extractBearerToken(readAuthorizationHeader(headers));
    if (!token || !/^[0-9a-f]{64}$/i.test(expectedSecretHash)) {
      return { valid: false };
    }

    const actualDigest = createHash("sha256").update(token, "utf8").digest();
    const expectedDigest = Buffer.from(expectedSecretHash, "hex");
    if (
      actualDigest.length !== expectedDigest.length ||
      !timingSafeEqual(actualDigest, expectedDigest)
    ) {
      return { valid: false };
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(rawBody);
    } catch {
      return { valid: false };
    }

    const parsed = webhookPayloadSchema.safeParse(rawJson);
    if (!parsed.success) {
      return { valid: false };
    }

    const consignmentId =
      parsed.data.consignment_id !== undefined
        ? String(parsed.data.consignment_id)
        : null;
    const invoice = parsed.data.invoice ?? null;
    if (!consignmentId && !invoice) {
      return { valid: false };
    }

    return {
      valid: true,
      event: {
        consignmentId,
        invoice,
        status: mapSteadfastStatus(parsed.data.status),
        rawStatus: parsed.data.status,
        trackingMessage: parsed.data.tracking_message ?? null,
        rawPayload:
          typeof rawJson === "object" && rawJson !== null
            ? (rawJson as Record<string, unknown>)
            : {},
      },
    };
  }

  private async fetchJson(
    url: string,
    init: RequestInit,
  ): Promise<{ httpStatus: number; payload: Record<string, unknown> }> {
    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error: unknown) {
      const message =
        error instanceof Error ? error.message : "Steadfast HTTP request failed.";
      throw new CourierApiError(message, {
        statusCode: 502,
        isClientRejection: false,
        retryable: true,
      });
    }

    let rawJson: unknown = {};
    try {
      const text = await response.text();
      if (text.trim().length > 0) {
        rawJson = JSON.parse(text);
      }
    } catch {
      throw new CourierApiError(
        `Steadfast returned non-JSON payload (${String(response.status)}).`,
        {
          statusCode: 502,
          isClientRejection: false,
          retryable: response.status >= 500,
        },
      );
    }

    const payload =
      typeof rawJson === "object" && rawJson !== null && !Array.isArray(rawJson)
        ? (rawJson as Record<string, unknown>)
        : {};
    return { httpStatus: response.status, payload };
  }
}
