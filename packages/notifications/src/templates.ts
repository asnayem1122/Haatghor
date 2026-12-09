import "server-only";

export const MAX_SMS_GSM7_LENGTH = 160;
const FALLBACK_STORE_NAME = "Haatghor";

// GSM-7 printable ASCII + extension brackets/braces/tilde/pipe/caret/backslash/euro.
// Strips emojis, Bangla Unicode, control chars, smart quotes, and currency symbols like ৳.
const GSM7_ALLOWED_CHAR_REGEX =
  /[A-Za-z0-9 @£$¥èéùìòÇØøÅå_ÆæßÉ!"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà^{}\\[~\]|€]/;

export function sanitizeGsm7Text(raw: string): string {
  let filtered = "";
  for (const ch of raw) {
    if (ch === "\r" || ch === "\n" || ch === "\t") {
      filtered += " ";
    } else if (GSM7_ALLOWED_CHAR_REGEX.test(ch)) {
      filtered += ch;
    }
  }
  return filtered.replace(/\s+/g, " ").trim();
}

function formatStorePrefix(storeName: string): string {
  const sanitized = sanitizeGsm7Text(storeName);
  return sanitized.length > 0 ? sanitized : FALLBACK_STORE_NAME;
}

function formatSmsMessage(storeName: string, body: string): string {
  const prefix = `[${formatStorePrefix(storeName)}]`;
  const cleanBody = sanitizeGsm7Text(body);
  const combined = cleanBody ? `${prefix} ${cleanBody}` : prefix;
  return combined.slice(0, MAX_SMS_GSM7_LENGTH);
}

function formatAsciiBdtFromPaisa(paisa: number): string {
  const validPaisa = Math.max(0, Math.round(paisa));
  const wholeTaka = Math.floor(validPaisa / 100);
  const remainderPaisa = validPaisa % 100;
  const formattedWhole = wholeTaka.toLocaleString("en-US");
  return remainderPaisa === 0
    ? formattedWhole
    : `${formattedWhole}.${String(remainderPaisa).padStart(2, "0")}`;
}

export function buildOrderPlacedSms(input: {
  storeName: string;
  orderNumber: string;
  totalPaisa: number;
}): string {
  const totalBdt = formatAsciiBdtFromPaisa(input.totalPaisa);
  return formatSmsMessage(
    input.storeName,
    `Order ${input.orderNumber} confirmed. Total: BDT ${totalBdt}.`,
  );
}

export function buildOrderPaymentVerifiedSms(input: {
  storeName: string;
  orderNumber: string;
}): string {
  return formatSmsMessage(
    input.storeName,
    `Payment verified for order ${input.orderNumber}.`,
  );
}

export function buildOrderPaymentRejectedSms(input: {
  storeName: string;
  orderNumber: string;
}): string {
  return formatSmsMessage(
    input.storeName,
    `Payment rejected for order ${input.orderNumber}. Please check details or reorder.`,
  );
}

export function buildOrderShippedSms(input: {
  storeName: string;
  orderNumber: string;
  trackingCode?: string | null | undefined;
  consignmentId?: string | null | undefined;
}): string {
  const trackingRef =
    input.trackingCode?.trim() || input.consignmentId?.trim() || "pending";
  return formatSmsMessage(
    input.storeName,
    `Order ${input.orderNumber} shipped. Track: ${trackingRef}.`,
  );
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeEmailHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

export interface EmailTemplateContent {
  subject: string;
  html: string;
  text: string;
}

export function buildLatePaymentEmail(input: {
  storeName: string;
  orderNumber: string;
  orderId: string;
  totalPaisa: number;
  appBaseUrl: string;
}): EmailTemplateContent {
  const storeLabel = sanitizeEmailHeaderValue(input.storeName) || FALLBACK_STORE_NAME;
  const orderNumber = sanitizeEmailHeaderValue(input.orderNumber);
  const totalBdt = formatAsciiBdtFromPaisa(input.totalPaisa);
  const normalizedBaseUrl = input.appBaseUrl.replace(/\/+$/, "");
  const orderUrl = `${normalizedBaseUrl}/orders/${encodeURIComponent(input.orderId)}`;

  const subject = `[${storeLabel}] Late payment alert for cancelled order ${orderNumber}`;
  const text = [
    `Store: ${storeLabel}`,
    `SSLCommerz IPN settled BDT ${totalBdt} for order ${orderNumber} after its 20-minute payment reservation expired and the order was cancelled.`,
    `Please review and process a refund if required: ${orderUrl}`,
  ].join("\n\n");

  const html = [
    `<p><strong>${escapeHtml(storeLabel)}</strong></p>`,
    `<p>An SSLCommerz IPN settled <strong>BDT ${escapeHtml(totalBdt)}</strong> for order <strong>${escapeHtml(orderNumber)}</strong> after its 20-minute payment reservation expired and the order was cancelled.</p>`,
    `<p><a href="${escapeHtml(orderUrl)}">Review Order &amp; Refund Status</a></p>`,
  ].join("\n");

  return { subject, html, text };
}

export function buildStaffInvitationEmail(input: {
  storeName: string;
  role: string;
  invitationId: string;
  baseUrl: string;
}): EmailTemplateContent {
  const storeLabel = sanitizeEmailHeaderValue(input.storeName) || FALLBACK_STORE_NAME;
  const roleLabel = sanitizeEmailHeaderValue(input.role);
  const normalizedBaseUrl = input.baseUrl.replace(/\/+$/, "");
  const inviteUrl = `${normalizedBaseUrl}/invite/${encodeURIComponent(input.invitationId)}`;

  const subject = `[${storeLabel}] You are invited as ${roleLabel}`;
  const text = [
    `You have been invited to join ${storeLabel} on Haatghor as ${roleLabel}.`,
    `Accept your invitation: ${inviteUrl}`,
  ].join("\n\n");

  const html = [
    `<p>You have been invited to join <strong>${escapeHtml(storeLabel)}</strong> on Haatghor as <strong>${escapeHtml(roleLabel)}</strong>.</p>`,
    `<p><a href="${escapeHtml(inviteUrl)}">Accept Staff Invitation</a></p>`,
  ].join("\n");

  return { subject, html, text };
}
