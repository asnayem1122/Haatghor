import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { AppError } from "@haatghor/shared";
import {
  formatPaisaToBdtDecimal,
  parseBdtDecimalToPaisa,
  type InitPaymentSessionInput,
  type InitPaymentSessionResult,
  type IpnSignatureCheckInput,
  type PaymentGatewayAdapter,
  type SslCommerzCredentials,
  type ValidatedTransactionResult,
} from "./adapter";

const SSLCOMMERZ_SANDBOX_BASE_URL = "https://sandbox.sslcommerz.com";
const SSLCOMMERZ_LIVE_BASE_URL = "https://securepay.sslcommerz.com";
const DEFAULT_REQUEST_TIMEOUT_MS = 8000;

export class PaymentGatewayError extends AppError {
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
    super("PAYMENT_UPSTREAM_ERROR", message, options.statusCode ?? 502);
    this.name = "PaymentGatewayError";
    this.isClientRejection = options.isClientRejection;
    this.retryable = options.retryable;
  }
}

export function resolveSslCommerzBaseUrl(
  isSandbox: boolean,
  explicitBaseUrl?: string,
): string {
  const configured =
    explicitBaseUrl?.trim() ||
    process.env.SSLCOMMERZ_API_BASE_URL?.trim() ||
    (isSandbox ? SSLCOMMERZ_SANDBOX_BASE_URL : SSLCOMMERZ_LIVE_BASE_URL);
  return configured.replace(/\/+$/, "");
}

const initSessionResponseSchema = z.object({
  status: z.string().optional(),
  failedreason: z.string().optional(),
  sessionkey: z.string().optional(),
  GatewayPageURL: z.string().optional(),
});

const validateTransactionResponseSchema = z.object({
  status: z.string().optional(),
  tran_id: z.string().optional(),
  val_id: z.string().optional(),
  amount: z.union([z.string(), z.number()]).optional(),
  currency: z.string().optional(),
  currency_type: z.string().optional(),
  bank_tran_id: z.string().optional(),
  card_type: z.string().optional(),
});

export interface SslCommerzAdapterOptions {
  baseUrl?: string;
  timeoutMs?: number;
}

export class SslCommerzAdapter implements PaymentGatewayAdapter {
  public readonly provider = "sslcommerz" as const;
  private readonly explicitBaseUrl: string | undefined;
  private readonly timeoutMs: number;

  public constructor(options?: SslCommerzAdapterOptions) {
    this.explicitBaseUrl = options?.baseUrl;
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  public async initSession(
    credentials: SslCommerzCredentials,
    input: InitPaymentSessionInput,
  ): Promise<InitPaymentSessionResult> {
    if (!Number.isSafeInteger(input.amountPaisa) || input.amountPaisa <= 0) {
      throw new AppError(
        "ZERO_TOTAL_BYOG_FORBIDDEN",
        "Online payment amount must be greater than 0 paisa.",
        422,
      );
    }

    const baseUrl = resolveSslCommerzBaseUrl(
      credentials.isSandbox,
      this.explicitBaseUrl,
    );

    const form = new URLSearchParams({
      store_id: credentials.storeId,
      store_passwd: credentials.storePasswd,
      total_amount: formatPaisaToBdtDecimal(input.amountPaisa),
      currency: input.currency ?? "BDT",
      tran_id: input.tranId,
      success_url: input.successUrl,
      fail_url: input.failUrl,
      cancel_url: input.cancelUrl,
      ipn_url: input.ipnUrl,
      emi_option: "0",
      cus_name: input.customerName,
      cus_email: "guest@haatghor.local",
      cus_add1: input.customerAddress,
      cus_city: "Dhaka",
      cus_postcode: "1205",
      cus_country: "Bangladesh",
      cus_phone: input.customerPhone,
      shipping_method: "NO",
      product_name: input.productName,
      product_category: input.productCategory ?? "General",
      product_profile: "general",
    });

    const { httpStatus, payload } = await this.fetchJson(
      `${baseUrl}/gwprocess/v4/api.php`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: form.toString(),
      },
    );

    if (httpStatus >= 500) {
      throw new PaymentGatewayError(
        `SSLCommerz session init failed with HTTP ${String(httpStatus)}.`,
        { statusCode: 502, isClientRejection: false, retryable: true },
      );
    }
    if (httpStatus >= 400) {
      throw new PaymentGatewayError(
        `SSLCommerz rejected session init with HTTP ${String(httpStatus)}.`,
        { statusCode: 502, isClientRejection: true, retryable: false },
      );
    }

    const parsed = initSessionResponseSchema.safeParse(payload);
    if (
      !parsed.success ||
      parsed.data.status?.toUpperCase() !== "SUCCESS" ||
      !parsed.data.GatewayPageURL ||
      !parsed.data.sessionkey
    ) {
      const reason = parsed.success
        ? parsed.data.failedreason || "SSLCommerz session initialization failed."
        : "SSLCommerz returned an invalid session response.";
      throw new PaymentGatewayError(reason, {
        statusCode: 502,
        isClientRejection: true,
        retryable: false,
      });
    }

    return {
      sessionKey: parsed.data.sessionkey,
      gatewayPageUrl: parsed.data.GatewayPageURL,
      rawPayload: payload,
    };
  }

  public verifyIpnSignature(input: IpnSignatureCheckInput): boolean {
    const verifySign = input.payload.verify_sign?.trim() ?? "";
    const verifyKey = input.payload.verify_key?.trim() ?? "";

    if (!/^[0-9a-f]{32}$/i.test(verifySign) || !verifyKey) {
      return false;
    }

    const fieldMap = new Map<string, string>();
    for (const rawField of verifyKey.split(",")) {
      const field = rawField.trim();
      if (!field || field === "store_passwd") {
        continue;
      }
      fieldMap.set(field, input.payload[field] ?? "");
    }

    if (fieldMap.size === 0) {
      return false;
    }

    const storePasswdMd5 = createHash("md5")
      .update(input.storePasswd, "utf8")
      .digest("hex");
    fieldMap.set("store_passwd", storePasswdMd5);

    const sortedKeys = Array.from(fieldMap.keys()).sort();
    const canonicalString = sortedKeys
      .map((key) => `${key}=${fieldMap.get(key) ?? ""}`)
      .join("&");

    const computedDigest = createHash("md5")
      .update(canonicalString, "utf8")
      .digest();
    const providedDigest = Buffer.from(verifySign, "hex");

    if (computedDigest.length !== providedDigest.length) {
      return false;
    }

    return timingSafeEqual(computedDigest, providedDigest);
  }

  public async validateTransaction(
    credentials: SslCommerzCredentials,
    valId: string,
  ): Promise<ValidatedTransactionResult> {
    const trimmedValId = valId.trim();
    if (!trimmedValId) {
      throw new PaymentGatewayError("Missing SSLCommerz val_id.", {
        statusCode: 502,
        isClientRejection: true,
        retryable: false,
      });
    }

    const baseUrl = resolveSslCommerzBaseUrl(
      credentials.isSandbox,
      this.explicitBaseUrl,
    );
    const params = new URLSearchParams({
      val_id: trimmedValId,
      store_id: credentials.storeId,
      store_passwd: credentials.storePasswd,
      v: "1",
      format: "json",
    });

    const { httpStatus, payload } = await this.fetchJson(
      `${baseUrl}/validator/api/validationserverAPI.php?${params.toString()}`,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
      },
    );

    if (httpStatus >= 500) {
      throw new PaymentGatewayError(
        `SSLCommerz validation returned HTTP ${String(httpStatus)}.`,
        { statusCode: 502, isClientRejection: false, retryable: true },
      );
    }
    if (httpStatus >= 400) {
      throw new PaymentGatewayError(
        `SSLCommerz validation rejected request with HTTP ${String(httpStatus)}.`,
        { statusCode: 502, isClientRejection: true, retryable: false },
      );
    }

    const parsed = validateTransactionResponseSchema.safeParse(payload);
    if (!parsed.success) {
      throw new PaymentGatewayError(
        "SSLCommerz validation returned malformed payload.",
        { statusCode: 502, isClientRejection: false, retryable: true },
      );
    }

    const status = (parsed.data.status ?? "INVALID").trim().toUpperCase();
    const isValidStatus = status === "VALID" || status === "VALIDATED";
    const tranId = (parsed.data.tran_id ?? "").trim();
    const returnedValId = (parsed.data.val_id ?? trimmedValId).trim();
    const currency = (
      parsed.data.currency ??
      parsed.data.currency_type ??
      ""
    )
      .trim()
      .toUpperCase();

    let amountPaisa = 0;
    if (parsed.data.amount !== undefined) {
      amountPaisa = parseBdtDecimalToPaisa(parsed.data.amount);
    }

    return {
      valid: isValidStatus,
      status,
      tranId,
      valId: returnedValId,
      amountPaisa,
      currency,
      bankTranId: parsed.data.bank_tran_id?.trim() || null,
      cardType: parsed.data.card_type?.trim() || null,
      rawPayload: payload,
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
        error instanceof Error
          ? error.message
          : "SSLCommerz HTTP request failed.";
      throw new PaymentGatewayError(message, {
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
      throw new PaymentGatewayError(
        `SSLCommerz returned non-JSON payload (${String(response.status)}).`,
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
