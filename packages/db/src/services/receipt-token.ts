import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const MIN_SECRET_LENGTH = 32;

function resolveSecret(
  secretOverride: string | undefined,
  envKey: "RECEIPT_TOKEN_SECRET" | "RECEIPT_TOKEN_SECRET_PREVIOUS",
): string {
  const raw = (secretOverride ?? process.env[envKey] ?? "").trim();
  if (raw.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `${envKey} must be configured with at least ${String(MIN_SECRET_LENGTH)} characters.`,
    );
  }
  return raw;
}

export function deriveReceiptToken(
  tenantId: string,
  orderId: string,
  idempotencyKey: string,
  secretOverride?: string,
): string {
  const secret = resolveSecret(secretOverride, "RECEIPT_TOKEN_SECRET");
  return createHmac("sha256", secret)
    .update(`${tenantId}:${orderId}:${idempotencyKey}`)
    .digest("base64url");
}

export function hashReceiptToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Constant-time verification of a guest receipt token against a stored SHA-256 hash.
 * Supports optional rotation context when verifying derived tokens against current
 * or previous secrets.
 */
export function verifyReceiptToken(
  token: string | null | undefined,
  expectedHash: string,
  rotationContext?: {
    tenantId: string;
    orderId: string;
    idempotencyKey: string;
    secret?: string | undefined;
    previousSecret?: string | undefined;
  },
): boolean {
  if (!token || !expectedHash) {
    return false;
  }

  const candidateHash = hashReceiptToken(token);
  const candidateBuf = Buffer.from(candidateHash, "utf8");
  const expectedBuf = Buffer.from(expectedHash, "utf8");
  if (
    candidateBuf.length === expectedBuf.length &&
    timingSafeEqual(candidateBuf, expectedBuf)
  ) {
    return true;
  }

  if (rotationContext) {
    const previousRaw = (
      rotationContext.previousSecret ??
      process.env.RECEIPT_TOKEN_SECRET_PREVIOUS ??
      ""
    ).trim();
    if (previousRaw.length >= MIN_SECRET_LENGTH) {
      const prevToken = deriveReceiptToken(
        rotationContext.tenantId,
        rotationContext.orderId,
        rotationContext.idempotencyKey,
        previousRaw,
      );
      const prevHash = hashReceiptToken(prevToken);
      const prevTokenBuf = Buffer.from(token, "utf8");
      const expectedPrevTokenBuf = Buffer.from(prevToken, "utf8");
      const prevHashBuf = Buffer.from(prevHash, "utf8");
      if (
        prevTokenBuf.length === expectedPrevTokenBuf.length &&
        timingSafeEqual(prevTokenBuf, expectedPrevTokenBuf) &&
        prevHashBuf.length === expectedBuf.length &&
        timingSafeEqual(prevHashBuf, expectedBuf)
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Re-derives the receipt token for an idempotent order retry, checking both
 * `RECEIPT_TOKEN_SECRET` and optional `RECEIPT_TOKEN_SECRET_PREVIOUS` against
 * the persisted `receipt_token_hash`.
 */
export function resolveIdempotentReceiptToken(params: {
  tenantId: string;
  orderId: string;
  idempotencyKey: string;
  expectedHash: string;
  secret?: string | undefined;
  previousSecret?: string | undefined;
}): string {
  const currentToken = deriveReceiptToken(
    params.tenantId,
    params.orderId,
    params.idempotencyKey,
    params.secret,
  );
  if (verifyReceiptToken(currentToken, params.expectedHash)) {
    return currentToken;
  }

  const previousRaw = (
    params.previousSecret ??
    process.env.RECEIPT_TOKEN_SECRET_PREVIOUS ??
    ""
  ).trim();
  if (previousRaw.length >= MIN_SECRET_LENGTH) {
    const previousToken = deriveReceiptToken(
      params.tenantId,
      params.orderId,
      params.idempotencyKey,
      previousRaw,
    );
    if (verifyReceiptToken(previousToken, params.expectedHash)) {
      return previousToken;
    }
  }

  throw new Error(
    "Unable to re-derive receipt token matching stored receipt_token_hash.",
  );
}
