import "server-only";
import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";

export const MAX_BOUNDED_BODY_BYTES = 65_536;
export const PENDING_RECEIPT_COOKIE_PREFIX = "hg_pending_receipt_";
export const PENDING_RECEIPT_COOKIE_MAX_AGE_SECONDS = 1800;

export function buildPendingReceiptCookieName(orderNumber: string): string {
  return `${PENDING_RECEIPT_COOKIE_PREFIX}${orderNumber}`;
}

/**
 * Derives cookie `Secure` solely from the incoming request protocol (or trusted
 * `X-Forwarded-Proto` when `TRUST_PROXY_HEADERS === "true"`), never `NODE_ENV`.
 */
export function isSecureRequestProtocol(request: NextRequest | Request): boolean {
  if (process.env.TRUST_PROXY_HEADERS === "true") {
    const forwardedProto = request.headers.get("x-forwarded-proto");
    if (forwardedProto) {
      const primary = forwardedProto.split(",")[0]?.trim().toLowerCase();
      if (primary === "https") {
        return true;
      }
      if (primary === "http") {
        return false;
      }
    }
  }

  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

export async function readBoundedBodyText(
  request: NextRequest | Request,
  maxBytes: number = MAX_BOUNDED_BODY_BYTES,
): Promise<{ ok: true; text: string } | { ok: false }> {
  const rawContentLength = request.headers.get("content-length");
  if (rawContentLength !== null) {
    const declaredBytes = Number(rawContentLength);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      return { ok: false };
    }
  }

  if (!request.body) {
    const text = await request.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      return { ok: false };
    }
    return { ok: true, text };
  }

  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for (;;) {
    const chunkResult = await reader.read();
    if (chunkResult.done) {
      break;
    }
    totalBytes += chunkResult.value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { ok: false };
    }
    chunks.push(Buffer.from(chunkResult.value));
  }

  return { ok: true, text: Buffer.concat(chunks).toString("utf8") };
}

export function isAuthorizedBearerToken(
  authorizationHeader: string | null,
  expectedSecret: string | undefined,
): boolean {
  if (!authorizationHeader || !expectedSecret) {
    return false;
  }

  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  const token = match?.[1];
  if (!token) {
    return false;
  }

  const tokenBuf = Buffer.from(token, "utf8");
  const secretBuf = Buffer.from(expectedSecret, "utf8");
  if (tokenBuf.length !== secretBuf.length) {
    return false;
  }

  return timingSafeEqual(tokenBuf, secretBuf);
}

function readTrustedHostHeader(request: NextRequest | Request): string {
  const trustProxy = process.env.TRUST_PROXY_HEADERS === "true";
  if (trustProxy) {
    const xfHost = request.headers.get("x-forwarded-host")?.trim();
    if (xfHost && !xfHost.includes(",")) {
      return xfHost.toLowerCase();
    }
  }
  const host = request.headers.get("host")?.trim();
  if (host && !host.includes(",")) {
    return host.toLowerCase();
  }
  return new URL(request.url).host.toLowerCase();
}

/**
 * Builds the public storefront origin (`http(s)://<host>[:port]`) preserving the
 * validated port so local dev / CI (`kalam.localhost:3000`) callbacks round-trip.
 */
export function buildPublicStorefrontOrigin(
  request: NextRequest | Request,
): string {
  const protocol = isSecureRequestProtocol(request) ? "https" : "http";
  const hostWithPort = readTrustedHostHeader(request);
  return `${protocol}://${hostWithPort}`;
}

/**
 * Builds the public SSLCommerz IPN URL on `api.<ROOT_DOMAIN>`, preserving
 * non-standard ports in local dev / CI.
 */
export function buildApiIpnUrl(
  request: NextRequest | Request,
  tenantId: string,
): string {
  const protocol = isSecureRequestProtocol(request) ? "https" : "http";
  const rootDomain = (process.env.ROOT_DOMAIN ?? "localhost:3000")
    .trim()
    .toLowerCase();
  return `${protocol}://api.${rootDomain}/api/webhooks/payment/sslcommerz/${encodeURIComponent(tenantId)}`;
}
