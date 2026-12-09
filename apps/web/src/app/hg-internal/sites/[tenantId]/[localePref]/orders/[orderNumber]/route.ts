import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  getOrderReceiptByNumber,
  resolveIdempotentReceiptToken,
  verifyReceiptToken,
  withTenant,
} from "@haatghor/db";
import { buildPendingReceiptCookieName } from "@/lib/request-helpers";
import {
  formatBdtFromPaisa,
  localePreferenceSchema,
  maskMfsPhone,
  maskMfsTrxId,
  pickLocalizedText,
  STOREFRONT_COPY,
  THEME_PRESETS,
  type StorefrontCopyDictionary,
  type ThemePreset,
} from "@haatghor/shared";
import {
  getStorefrontThemeCssVars,
  STOREFRONT_THEME_TOKENS,
} from "@haatghor/ui";
import { resolveEffectiveStoreLocale } from "@/lib/storefront-context";
import { getTenantProfileCached } from "@/lib/tenant-profile-cache";

const tenantIdSchema = z.string().uuid();

const RECEIPT_SECURITY_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store, private",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function receiptNotFoundResponse(): NextResponse {
  const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <meta name="referrer" content="no-referrer" />
    <title>Order Not Found</title>
  </head>
  <body style="font-family: system-ui, sans-serif; padding: 2rem; text-align: center;">
    <h1>404 - Order Not Found</h1>
  </body>
</html>`;
  return new NextResponse(html, {
    status: 404,
    headers: RECEIPT_SECURITY_HEADERS,
  });
}

function getOrderStatusLabel(
  orderStatus: string,
  copy: StorefrontCopyDictionary,
): string {
  switch (orderStatus) {
    case "confirmed":
      return copy.receipt.statusConfirmed;
    case "packed":
      return copy.receipt.statusPacked;
    case "shipped":
      return copy.receipt.statusShipped;
    case "delivered":
      return copy.receipt.statusDelivered;
    case "returned":
      return copy.receipt.statusReturned;
    case "cancelled":
      return copy.receipt.statusCancelled;
    default:
      return copy.receipt.statusPending;
  }
}

function getPaymentStatusLabel(
  paymentMethod: string,
  paymentStatus: string,
  copy: StorefrontCopyDictionary,
): string {
  if (paymentMethod === "byog_sslcommerz") {
    switch (paymentStatus) {
      case "paid":
        return copy.receipt.paymentPaidSslcommerz;
      case "refunded":
        return copy.receipt.paymentRefunded;
      default:
        return copy.receipt.paymentPendingPayment;
    }
  }
  if (paymentMethod === "manual_mfs") {
    switch (paymentStatus) {
      case "paid":
        return copy.receipt.paymentPaidMfs;
      case "rejected":
        return copy.receipt.paymentRejected;
      default:
        return copy.receipt.paymentPendingVerification;
    }
  }
  return paymentStatus === "paid"
    ? copy.receipt.paymentPaidCod
    : copy.receipt.paymentUnpaidCod;
}

function getReceiptHeading(
  orderStatus: string,
  paymentStatus: string,
  paymentQuery: string | null,
  copy: StorefrontCopyDictionary,
): string {
  if (paymentQuery === "reconciling") {
    return copy.receipt.titleReconciling;
  }
  if (paymentStatus === "refunded") {
    return copy.receipt.titleRefunded;
  }
  if (orderStatus === "cancelled") {
    return copy.receipt.titleCancelled;
  }
  if (orderStatus === "delivered") {
    return copy.receipt.titleDelivered;
  }
  if (paymentStatus === "pending_payment") {
    return copy.receipt.titlePendingPayment;
  }
  if (paymentStatus === "pending_verification") {
    return copy.receipt.titlePendingReview;
  }
  return copy.receipt.title;
}

function normalizeThemePreset(raw: string): ThemePreset {
  return (THEME_PRESETS as readonly string[]).includes(raw)
    ? (raw as ThemePreset)
    : "editorial-minimal";
}

export async function GET(
  request: NextRequest,
  context: {
    params: Promise<{
      tenantId: string;
      localePref: string;
      orderNumber: string;
    }>;
  },
): Promise<NextResponse> {
  const { tenantId, localePref, orderNumber } = await context.params;
  const parsedTenantId = tenantIdSchema.safeParse(tenantId);
  const parsedLocalePref = localePreferenceSchema.safeParse(localePref);

  const surface = request.headers.get("x-haatghor-surface");
  const verifiedTenantId = request.headers.get("x-haatghor-tenant-id");

  if (
    !parsedTenantId.success ||
    !parsedLocalePref.success ||
    surface !== "storefront" ||
    !verifiedTenantId ||
    verifiedTenantId !== parsedTenantId.data
  ) {
    return receiptNotFoundResponse();
  }

  const profile = await getTenantProfileCached(parsedTenantId.data);
  if (!profile) {
    return receiptNotFoundResponse();
  }

  const record = await withTenant(parsedTenantId.data, (tx) =>
    getOrderReceiptByNumber(tx, parsedTenantId.data, orderNumber),
  );

  const queryToken = request.nextUrl.searchParams.get("token");
  const cookieToken = record
    ? request.cookies.get(buildPendingReceiptCookieName(record.order.orderNumber))
        ?.value ?? null
    : null;

  const verifyWith = (candidate: string | null): boolean =>
    Boolean(
      record &&
        verifyReceiptToken(candidate, record.order.receiptTokenHash, {
          tenantId: parsedTenantId.data,
          orderId: record.order.id,
          idempotencyKey: record.order.idempotencyKey,
        }),
    );

  const authorizedByQuery = verifyWith(queryToken);
  const authorizedByCookie = !authorizedByQuery && verifyWith(cookieToken);

  if (!record || (!authorizedByQuery && !authorizedByCookie)) {
    return receiptNotFoundResponse();
  }

  const bookmarkToken = authorizedByQuery
    ? queryToken
    : resolveIdempotentReceiptToken({
        tenantId: parsedTenantId.data,
        orderId: record.order.id,
        idempotencyKey: record.order.idempotencyKey,
        expectedHash: record.order.receiptTokenHash,
      });

  const paymentQuery = request.nextUrl.searchParams.get("payment");
  const effectiveLocale = resolveEffectiveStoreLocale(
    parsedLocalePref.data,
    profile.defaultLocale,
  );
  const themePreset = normalizeThemePreset(profile.themePreset);
  const cssVars = getStorefrontThemeCssVars(themePreset, profile.accentHex);
  const tokens = STOREFRONT_THEME_TOKENS[themePreset];
  const copy = STOREFRONT_COPY[effectiveLocale];
  const { order, items, trackingCode, shipmentStatus } = record;
  const receiptHeading = getReceiptHeading(
    order.orderStatus,
    order.paymentStatus,
    paymentQuery,
    copy,
  );
  const orderStatusLabel = getOrderStatusLabel(order.orderStatus, copy);
  const paymentStatusLabel = getPaymentStatusLabel(
    order.paymentMethod,
    order.paymentStatus,
    copy,
  );

  const cssVarsInline = Object.entries(cssVars)
    .map(([key, val]) => `${key}: ${val};`)
    .join(" ");

  const deliveryZoneLabel =
    (copy.deliveryZones as Record<string, string>)[order.deliveryZone] ??
    order.deliveryZone;

  const itemsHtml = items
    .map((item) => {
      const itemTitle = pickLocalizedText(
        effectiveLocale,
        item.productTitleEn,
        item.productTitleBn,
      );
      return `<div style="display:flex;justify-content:space-between;gap:1rem;padding:0.75rem 0;border-bottom:1px solid var(--hg-border);">
        <div>
          <p style="margin:0;font-weight:600;color:var(--hg-ink);">${escapeHtml(itemTitle)}</p>
          <p style="margin:0.25rem 0 0;font-size:0.75rem;color:var(--hg-ink-muted);">${escapeHtml(item.variantTitle)} &middot; ${escapeHtml(copy.receipt.qtyLabel)}: ${String(item.qty)}</p>
        </div>
        <span style="font-weight:600;font-variant-numeric:tabular-nums;">${escapeHtml(formatBdtFromPaisa(item.lineTotalPaisa, effectiveLocale))}</span>
      </div>`;
    })
    .join("");

  const bundleDiscountHtml =
    order.bundleDiscountPaisa > 0
      ? `<div style="display:flex;justify-content:space-between;color:#065f46;">
          <span>${escapeHtml(copy.cart.bundleDiscount)}</span>
          <span style="font-variant-numeric:tabular-nums;">-${escapeHtml(formatBdtFromPaisa(order.bundleDiscountPaisa, effectiveLocale))}</span>
        </div>`
      : "";

  const couponDiscountHtml =
    order.couponDiscountPaisa > 0
      ? `<div style="display:flex;justify-content:space-between;color:#065f46;">
          <span>${escapeHtml(copy.cart.couponDiscount)} (${escapeHtml(order.couponCode ?? "")})</span>
          <span style="font-variant-numeric:tabular-nums;">-${escapeHtml(formatBdtFromPaisa(order.couponDiscountPaisa, effectiveLocale))}</span>
        </div>`
      : "";

  const deliveryFeeText =
    order.deliveryFeePaisa === 0
      ? copy.cart.freeShippingApplied
      : formatBdtFromPaisa(order.deliveryFeePaisa, effectiveLocale);

  const noteHtml = order.customerNote
    ? `<p style="margin:0.25rem 0 0;font-size:0.75rem;color:var(--hg-ink-muted);">${escapeHtml(order.customerNote)}</p>`
    : "";

  const mfsSummaryHtml =
    order.paymentMethod === "manual_mfs" &&
    order.mfsProvider &&
    order.mfsSenderPhone &&
    order.mfsTrxId
      ? `<p data-testid="receipt-mfs-summary" style="margin:0.75rem 0 0;font-size:0.75rem;color:var(--hg-ink-muted);">${escapeHtml(copy.receipt.mfsSummaryLabel)}: ${escapeHtml(order.mfsProvider.toUpperCase())} &middot; ${escapeHtml(maskMfsPhone(order.mfsSenderPhone))} &middot; <span style="font-family:monospace;">${escapeHtml(maskMfsTrxId(order.mfsTrxId))}</span></p>`
      : "";

  const trackingHtml = trackingCode
    ? `<div style="margin-top:0.75rem;padding-top:0.75rem;border-top:1px solid var(--hg-border);font-size:0.8125rem;">
        <p style="margin:0;">${escapeHtml(copy.receipt.trackingCodeLabel)}: <strong data-testid="receipt-tracking-code" style="font-family:monospace;">${escapeHtml(trackingCode)}</strong></p>
        ${
          shipmentStatus
            ? `<p style="margin:0.25rem 0 0;color:var(--hg-ink-muted);">${escapeHtml(copy.receipt.shipmentStatusLabel)}: <span data-testid="receipt-shipment-status">${escapeHtml(shipmentStatus)}</span></p>`
            : ""
        }
      </div>`
    : "";

  const byogNoticeHtml = (() => {
    const notices: string[] = [];
    if (paymentQuery === "reconciling") {
      notices.push(
        `<p data-testid="receipt-reconciling-notice" style="margin:0.75rem 0 0;padding:0.625rem 0.75rem;border:1px solid #d97706;background:#fffbeb;color:#92400e;border-radius:var(--hg-radius);font-size:0.8125rem;">${escapeHtml(copy.receipt.reconcilingNotice)}</p>`,
      );
    }
    if (
      order.paymentMethod === "byog_sslcommerz" &&
      order.paymentStatus === "pending_payment" &&
      order.orderStatus === "pending" &&
      order.reservationExpiresAt
    ) {
      notices.push(
        `<p data-testid="receipt-reservation-notice" style="margin:0.75rem 0 0;padding:0.625rem 0.75rem;border:1px solid var(--hg-border);background:var(--hg-surface);border-radius:var(--hg-radius);font-size:0.8125rem;">${escapeHtml(copy.receipt.reservationExpiresNotice)} (${escapeHtml(order.reservationExpiresAt.toISOString())})</p>`,
      );
    }
    if (
      order.paymentMethod === "byog_sslcommerz" &&
      order.paymentStatus === "pending_payment" &&
      order.orderStatus === "cancelled"
    ) {
      notices.push(
        `<p data-testid="receipt-expired-notice" style="margin:0.75rem 0 0;padding:0.625rem 0.75rem;border:1px solid #b91c1c;background:#fef2f2;color:#991b1b;border-radius:var(--hg-radius);font-size:0.8125rem;">${escapeHtml(copy.receipt.expiredCancelledNotice)}</p>`,
      );
    }
    if (
      order.latePaymentFlaggedAt !== null &&
      order.paymentStatus === "paid"
    ) {
      notices.push(
        `<p data-testid="receipt-late-payment-notice" style="margin:0.75rem 0 0;padding:0.625rem 0.75rem;border:1px solid #d97706;background:#fffbeb;color:#92400e;border-radius:var(--hg-radius);font-size:0.8125rem;">${escapeHtml(copy.receipt.latePaymentRefundNotice)}</p>`,
      );
    }
    return notices.join("");
  })();

  const bookmarkHtml = bookmarkToken
    ? `<p style="margin:0.5rem 0 0;font-size:0.75rem;"><a data-testid="receipt-bookmark-link" href="/orders/${escapeHtml(encodeURIComponent(order.orderNumber))}?token=${escapeHtml(encodeURIComponent(bookmarkToken))}" style="color:var(--hg-ink);text-decoration:underline;">${escapeHtml(copy.receipt.orderNumber)} Receipt Link</a></p>`
    : "";

  const html = `<!doctype html>
<html lang="${escapeHtml(effectiveLocale)}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex, nofollow" />
    <meta name="referrer" content="no-referrer" />
    <title>${escapeHtml(copy.receipt.title)} - ${escapeHtml(profile.displayName)}</title>
  </head>
  <body style="${escapeHtml(cssVarsInline)} margin:0;min-height:100vh;display:flex;flex-direction:column;background-color:var(--hg-surface);color:var(--hg-ink);font-family:var(--hg-font-sans);line-height:${escapeHtml(tokens.bodyLineHeight)};">
    <header style="border-bottom:1px solid var(--hg-border);background-color:var(--hg-surface);">
      <div style="max-width:72rem;margin:0 auto;padding:0.875rem 1rem;display:flex;align-items:center;justify-content:space-between;gap:0.75rem;">
        <a href="/" style="font-weight:700;font-size:1.125rem;color:var(--hg-ink);text-decoration:none;font-family:var(--hg-font-display);">${escapeHtml(profile.displayName)}</a>
        <nav aria-label="Storefront navigation" style="display:flex;align-items:center;gap:1rem;">
          <a href="/" style="font-size:0.875rem;font-weight:500;color:var(--hg-ink);text-decoration:none;">${effectiveLocale === "bn" ? "হোম" : "Home"}</a>
          <a href="/catalog" style="font-size:0.875rem;font-weight:500;color:var(--hg-ink);text-decoration:none;">${escapeHtml(copy.nav.catalog)}</a>
          <a href="/cart" data-testid="header-cart-link" style="display:inline-flex;align-items:center;gap:0.375rem;padding:0.375rem 0.75rem;font-size:0.875rem;font-weight:600;background-color:var(--hg-accent);color:var(--hg-accent-fg);border-radius:var(--hg-button-radius);text-decoration:none;">
            <span>${escapeHtml(copy.nav.cart)}</span>
            <span data-testid="header-cart-count" style="padding:0 0.375rem;border-radius:9999px;background:rgba(0,0,0,0.15);font-size:0.75rem;">0</span>
          </a>
        </nav>
      </div>
    </header>

    <main style="max-width:44rem;width:100%;margin:0 auto;flex:1;padding:2rem 1rem;box-sizing:border-box;">
      <section style="border:1px solid var(--hg-border);border-top:4px solid var(--hg-accent);background-color:var(--hg-surface-muted);border-radius:var(--hg-card-radius);padding:1.5rem;margin-bottom:1.25rem;">
        <h1 data-testid="receipt-heading" style="margin:0 0 0.5rem;font-size:1.625rem;color:var(--hg-ink);font-family:var(--hg-font-display);">${escapeHtml(receiptHeading)}</h1>
        <p style="margin:0 0 0.875rem;font-size:0.875rem;font-weight:600;">
          ${escapeHtml(copy.receipt.orderNumber)}: <span data-testid="receipt-order-number" style="font-family:monospace;padding:0.125rem 0.375rem;background:var(--hg-surface);border:1px solid var(--hg-border);border-radius:0.25rem;">${escapeHtml(order.orderNumber)}</span>
        </p>
        <div style="display:flex;flex-wrap:wrap;gap:0.5rem;font-size:0.75rem;font-weight:600;">
          <span data-testid="receipt-order-status" style="padding:0.25rem 0.75rem;border-radius:9999px;background-color:var(--hg-accent);color:var(--hg-accent-fg);">${escapeHtml(orderStatusLabel)}</span>
          <span data-testid="receipt-payment-status" style="padding:0.25rem 0.75rem;border-radius:9999px;border:1px solid var(--hg-border);background-color:var(--hg-surface);color:var(--hg-ink);">${escapeHtml(paymentStatusLabel)}</span>
        </div>
        ${mfsSummaryHtml}
        ${byogNoticeHtml}
        ${trackingHtml}
        <p style="margin:0.875rem 0 0;font-size:0.75rem;color:var(--hg-ink-muted);">${escapeHtml(copy.receipt.saveLinkNotice)}</p>
        ${bookmarkHtml}
      </section>

      <section style="border:1px solid var(--hg-border);background-color:var(--hg-surface);border-radius:var(--hg-card-radius);padding:1.25rem;margin-bottom:1.25rem;font-size:0.875rem;">
        <h2 style="margin:0 0 0.625rem;font-size:0.875rem;text-transform:uppercase;letter-spacing:0.04em;color:var(--hg-ink-muted);font-weight:700;">${escapeHtml(copy.receipt.deliveryDetails)}</h2>
        <p style="margin:0;font-weight:600;">${escapeHtml(order.customerName)}</p>
        <p style="margin:0.25rem 0 0;font-family:monospace;">${escapeHtml(order.customerPhone)}</p>
        <p style="margin:0.25rem 0 0;">${escapeHtml(deliveryZoneLabel)}</p>
        <p style="margin:0.25rem 0 0;color:var(--hg-ink-muted);">${escapeHtml(order.deliveryAddress)}</p>
        ${noteHtml}
      </section>

      <section style="border:1px solid var(--hg-border);background-color:var(--hg-surface);border-radius:var(--hg-card-radius);padding:1.25rem;margin-bottom:1.5rem;">
        <h2 style="margin:0 0 0.5rem;font-size:0.875rem;text-transform:uppercase;letter-spacing:0.04em;color:var(--hg-ink-muted);font-weight:700;">${escapeHtml(copy.receipt.itemsTitle)}</h2>
        <div>${itemsHtml}</div>
        <div style="display:flex;flex-direction:column;gap:0.375rem;padding-top:0.875rem;font-size:0.875rem;">
          <div style="display:flex;justify-content:space-between;">
            <span style="color:var(--hg-ink-muted);">${escapeHtml(copy.cart.subtotal)}</span>
            <span style="font-variant-numeric:tabular-nums;">${escapeHtml(formatBdtFromPaisa(order.subtotalPaisa, effectiveLocale))}</span>
          </div>
          ${bundleDiscountHtml}
          ${couponDiscountHtml}
          <div style="display:flex;justify-content:space-between;">
            <span style="color:var(--hg-ink-muted);">${escapeHtml(copy.cart.deliveryFee)}</span>
            <span style="font-variant-numeric:tabular-nums;">${escapeHtml(deliveryFeeText)}</span>
          </div>
          <div style="display:flex;justify-content:space-between;border-top:1px solid var(--hg-border);padding-top:0.625rem;margin-top:0.25rem;font-size:1.0625rem;font-weight:700;">
            <span>${escapeHtml(copy.cart.total)}</span>
            <span data-testid="receipt-total-paisa" style="font-variant-numeric:tabular-nums;">${escapeHtml(formatBdtFromPaisa(order.totalPaisa, effectiveLocale))}</span>
          </div>
        </div>
      </section>

      <a href="/" style="display:inline-block;padding:0.625rem 1.375rem;font-size:0.875rem;font-weight:600;background-color:var(--hg-accent);color:var(--hg-accent-fg);border-radius:var(--hg-button-radius);text-decoration:none;">${escapeHtml(copy.receipt.continueShopping)}</a>
    </main>

    <footer style="border-top:1px solid var(--hg-border);background-color:var(--hg-surface-muted);">
      <div style="max-width:72rem;margin:0 auto;padding:1.5rem 1rem;display:flex;flex-wrap:wrap;justify-content:space-between;gap:0.75rem;font-size:0.875rem;">
        <span>${escapeHtml(profile.displayName)}</span>
        <span style="color:var(--hg-ink-muted);">Powered by Haatghor</span>
      </div>
    </footer>
  </body>
</html>`;

  return new NextResponse(html, {
    status: 200,
    headers: RECEIPT_SECURITY_HEADERS,
  });
}
