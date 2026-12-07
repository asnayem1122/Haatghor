import { describe, expect, it } from "vitest";
import {
  buildTenantStorageKey,
  detectImageMimeFromMagicBytes,
  isValidTenantStorageKey,
  verifyImageMagicBytes,
} from "./magic-bytes";

const TENANT_A = "0194b8e2-4f10-7a2b-8c3d-111111111111";
const TENANT_B = "0194b8e2-4f10-7a2b-8c3d-222222222222";

function asciiBytes(str: string): number[] {
  return Array.from(str, (ch) => ch.charCodeAt(0));
}

describe("packages/storage magic-bytes & key validation", () => {
  it("accepts JPEG, PNG, WebP, and AVIF (ftypavif, ftypavis, and ftypmif1+avif)", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const webp = new Uint8Array([
      ...asciiBytes("RIFF"),
      0x24,
      0x00,
      0x00,
      0x00,
      ...asciiBytes("WEBP"),
    ]);
    const avifDirect = new Uint8Array([
      0x00,
      0x00,
      0x00,
      0x18,
      ...asciiBytes("ftyp"),
      ...asciiBytes("avif"),
    ]);
    const avifSequence = new Uint8Array([
      0x00,
      0x00,
      0x00,
      0x18,
      ...asciiBytes("ftyp"),
      ...asciiBytes("avis"),
    ]);
    const avifMif1 = new Uint8Array([
      0x00,
      0x00,
      0x00,
      0x20,
      ...asciiBytes("ftyp"),
      ...asciiBytes("mif1"),
      0x00,
      0x00,
      0x00,
      0x00,
      ...asciiBytes("miaf"),
      ...asciiBytes("avif"),
    ]);

    expect(verifyImageMagicBytes(jpeg, "image/jpeg")).toEqual({
      ok: true,
      detectedMime: "image/jpeg",
    });
    expect(verifyImageMagicBytes(png, "image/png")).toEqual({
      ok: true,
      detectedMime: "image/png",
    });
    expect(verifyImageMagicBytes(webp, "image/webp")).toEqual({
      ok: true,
      detectedMime: "image/webp",
    });
    expect(verifyImageMagicBytes(avifDirect, "image/avif")).toEqual({
      ok: true,
      detectedMime: "image/avif",
    });
    expect(verifyImageMagicBytes(avifSequence, "image/avif")).toEqual({
      ok: true,
      detectedMime: "image/avif",
    });
    expect(verifyImageMagicBytes(avifMif1, "image/avif")).toEqual({
      ok: true,
      detectedMime: "image/avif",
    });
  });

  it("rejects spoofed text, truncated headers, non-AVIF mif1, and MIME mismatches", () => {
    const plainText = new Uint8Array(asciiBytes("not an image at all"));
    const truncated = new Uint8Array([0xff, 0xd8]);
    const heicMif1 = new Uint8Array([
      0x00,
      0x00,
      0x00,
      0x1c,
      ...asciiBytes("ftyp"),
      ...asciiBytes("mif1"),
      0x00,
      0x00,
      0x00,
      0x00,
      ...asciiBytes("heic"),
    ]);
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

    expect(detectImageMimeFromMagicBytes(plainText)).toBeNull();
    expect(detectImageMimeFromMagicBytes(truncated)).toBeNull();
    expect(detectImageMimeFromMagicBytes(heicMif1)).toBeNull();
    expect(verifyImageMagicBytes(jpeg, "image/png")).toEqual({ ok: false });
  });

  it("generates and validates strict tenant-scoped product and brand keys", () => {
    const productKey = buildTenantStorageKey(TENANT_A, "product", "image/webp");
    const logoKey = buildTenantStorageKey(TENANT_A, "logo", "image/png");

    expect(isValidTenantStorageKey(productKey, TENANT_A, "product")).toBe(
      true,
    );
    expect(isValidTenantStorageKey(logoKey, TENANT_A, "logo")).toBe(true);

    // Cross-tenant and purpose mismatches fail
    expect(isValidTenantStorageKey(productKey, TENANT_B, "product")).toBe(
      false,
    );
    expect(isValidTenantStorageKey(productKey, TENANT_A, "logo")).toBe(false);
    expect(
      isValidTenantStorageKey(
        `tenants/${TENANT_A}/products/../escape.webp`,
        TENANT_A,
      ),
    ).toBe(false);
    expect(
      isValidTenantStorageKey(
        `tenants/${TENANT_A}/products/not-a-uuid.webp`,
        TENANT_A,
      ),
    ).toBe(false);
  });
});
