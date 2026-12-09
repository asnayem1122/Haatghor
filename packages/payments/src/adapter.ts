import "server-only";
import { AppError, type GatewayProvider } from "@haatghor/shared";

export interface SslCommerzCredentials {
  storeId: string;
  storePasswd: string;
  isSandbox: boolean;
}

export interface InitPaymentSessionInput {
  tranId: string;
  amountPaisa: number;
  currency?: "BDT";
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
  ipnUrl: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  productName: string;
  productCategory?: string;
}

export interface InitPaymentSessionResult {
  sessionKey: string;
  gatewayPageUrl: string;
  rawPayload: Record<string, unknown>;
}

export interface IpnSignatureCheckInput {
  payload: Record<string, string>;
  storePasswd: string;
}

export interface ValidatedTransactionResult {
  valid: boolean;
  status: string;
  tranId: string;
  valId: string;
  amountPaisa: number;
  currency: string;
  bankTranId: string | null;
  cardType: string | null;
  rawPayload: Record<string, unknown>;
}

export interface PaymentGatewayAdapter {
  readonly provider: GatewayProvider;
  initSession(
    credentials: SslCommerzCredentials,
    input: InitPaymentSessionInput,
  ): Promise<InitPaymentSessionResult>;
  verifyIpnSignature(input: IpnSignatureCheckInput): boolean;
  validateTransaction(
    credentials: SslCommerzCredentials,
    valId: string,
  ): Promise<ValidatedTransactionResult>;
}

const BDT_DECIMAL_REGEX = /^(\d+)(?:\.(\d{1,2}))?$/;

/**
 * Parses a BDT decimal string or number (up to 2 decimal places) into exact
 * integer paisa without IEEE-754 floating-point arithmetic.
 */
export function parseBdtDecimalToPaisa(rawAmount: string | number): number {
  const normalized =
    typeof rawAmount === "number"
      ? Number.isFinite(rawAmount)
        ? rawAmount.toFixed(2)
        : ""
      : rawAmount.trim();

  const match = BDT_DECIMAL_REGEX.exec(normalized);
  if (!match) {
    throw new AppError(
      "PAYMENT_UPSTREAM_ERROR",
      `Invalid BDT decimal amount returned by gateway: "${String(rawAmount)}".`,
      502,
    );
  }

  const wholePart = Number.parseInt(match[1] ?? "0", 10);
  const fractionRaw = match[2] ?? "";
  const fractionPadded = fractionRaw.padEnd(2, "0");
  const paisaPart = Number.parseInt(fractionPadded, 10);
  const totalPaisa = wholePart * 100 + paisaPart;

  if (!Number.isSafeInteger(totalPaisa) || totalPaisa < 0) {
    throw new AppError(
      "PAYMENT_UPSTREAM_ERROR",
      "Gateway amount exceeds safe integer paisa bounds.",
      502,
    );
  }

  return totalPaisa;
}

/**
 * Formats integer paisa as a 2-decimal BDT string (e.g. `125050 -> "1250.50"`)
 * without floating-point division.
 */
export function formatPaisaToBdtDecimal(amountPaisa: number): string {
  if (!Number.isSafeInteger(amountPaisa) || amountPaisa < 0) {
    throw new RangeError(
      `amountPaisa must be a non-negative safe integer, got ${String(amountPaisa)}.`,
    );
  }
  const whole = Math.floor(amountPaisa / 100);
  const frac = amountPaisa % 100;
  return `${String(whole)}.${String(frac).padStart(2, "0")}`;
}
