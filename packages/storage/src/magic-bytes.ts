import { randomUUID } from "node:crypto";
import { z } from "zod";

export const MAX_MEDIA_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAGIC_BYTE_PROBE_END = 63;

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
] as const;

export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export type MediaPurpose = "product" | "logo";

const MIME_TO_EXTENSION: Record<AllowedImageMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
};

const UUID_PATTERN =
  "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const EXT_PATTERN = "(?:jpg|jpeg|png|webp|avif)";

const tenantIdSchema = z.string().uuid();

export function buildTenantStorageKey(
  tenantId: string,
  purpose: MediaPurpose,
  mimeType: AllowedImageMimeType,
): string {
  const validTenantId = tenantIdSchema.parse(tenantId).toLowerCase();
  const folder = purpose === "product" ? "products" : "brand";
  const ext = MIME_TO_EXTENSION[mimeType];
  return `tenants/${validTenantId}/${folder}/${randomUUID().toLowerCase()}.${ext}`;
}

export function isValidTenantStorageKey(
  storageKey: string,
  tenantId: string,
  purpose?: MediaPurpose,
): boolean {
  const parsedTenant = tenantIdSchema.safeParse(tenantId);
  if (!parsedTenant.success) {
    return false;
  }
  const normalizedTenantId = parsedTenant.data.toLowerCase();
  const folderPattern =
    purpose === "product"
      ? "products"
      : purpose === "logo"
        ? "brand"
        : "(?:products|brand)";

  const regex = new RegExp(
    `^tenants/${normalizedTenantId}/${folderPattern}/${UUID_PATTERN}\\.${EXT_PATTERN}$`,
  );
  return regex.test(storageKey);
}

function readAscii4(bytes: Uint8Array, offset: number): string {
  if (offset + 4 > bytes.length) {
    return "";
  }
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );
}

function matchesJpeg(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  );
}

function matchesPng(bytes: Uint8Array): boolean {
  if (bytes.length < 8) {
    return false;
  }
  return (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

function matchesWebp(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 &&
    readAscii4(bytes, 0) === "RIFF" &&
    readAscii4(bytes, 8) === "WEBP"
  );
}

function matchesAvif(bytes: Uint8Array): boolean {
  if (bytes.length < 12 || readAscii4(bytes, 4) !== "ftyp") {
    return false;
  }

  const majorBrand = readAscii4(bytes, 8);
  if (majorBrand === "avif" || majorBrand === "avis") {
    return true;
  }

  if (majorBrand !== "mif1") {
    return false;
  }

  // ISO BMFF compatible_brands start at byte 16 in 4-byte entries.
  const boxSize =
    (((bytes[0] ?? 0) << 24) |
      ((bytes[1] ?? 0) << 16) |
      ((bytes[2] ?? 0) << 8) |
      (bytes[3] ?? 0)) >>>
    0;
  const scanLimit = Math.min(bytes.length, boxSize > 0 ? boxSize : bytes.length);

  for (let offset = 16; offset + 4 <= scanLimit; offset += 4) {
    const brand = readAscii4(bytes, offset);
    if (brand === "avif" || brand === "avis") {
      return true;
    }
  }

  return false;
}

export function detectImageMimeFromMagicBytes(
  bytes: Uint8Array,
): AllowedImageMimeType | null {
  if (matchesJpeg(bytes)) {
    return "image/jpeg";
  }
  if (matchesPng(bytes)) {
    return "image/png";
  }
  if (matchesWebp(bytes)) {
    return "image/webp";
  }
  if (matchesAvif(bytes)) {
    return "image/avif";
  }
  return null;
}

export function verifyImageMagicBytes(
  bytes: Uint8Array,
  expectedMime?: AllowedImageMimeType,
): { ok: true; detectedMime: AllowedImageMimeType } | { ok: false } {
  const detectedMime = detectImageMimeFromMagicBytes(bytes);
  if (!detectedMime) {
    return { ok: false };
  }
  if (expectedMime && detectedMime !== expectedMime) {
    return { ok: false };
  }
  return { ok: true, detectedMime };
}
