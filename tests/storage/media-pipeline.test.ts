import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildTenantStorageKey,
  createS3StorageAdapterFromEnv,
  isValidTenantStorageKey,
  MAGIC_BYTE_PROBE_END,
  MAX_MEDIA_UPLOAD_BYTES,
  verifyImageMagicBytes,
  type S3StorageAdapter,
} from "@haatghor/storage";

function loadEnvFallback(filePath: string): void {
  if (!existsSync(filePath)) {
    return;
  }
  const contents = readFileSync(filePath, "utf8");
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const separatorIdx = line.indexOf("=");
    if (separatorIdx <= 0) {
      continue;
    }
    const key = line.slice(0, separatorIdx).trim();
    const value = line.slice(separatorIdx + 1).trim();
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function asciiBytes(str: string): number[] {
  return Array.from(str, (ch) => ch.charCodeAt(0));
}

describe("Real S3/MinIO Media Upload & Magic-Byte Pipeline", () => {
  let adapter: S3StorageAdapter;
  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const cleanupKeys: string[] = [];

  beforeAll(() => {
    loadEnvFallback(resolve(process.cwd(), ".env.local"));
    loadEnvFallback(resolve(process.cwd(), ".env"));
    adapter = createS3StorageAdapterFromEnv();
  });

  afterAll(async () => {
    for (const key of cleanupKeys) {
      await adapter.deleteObject(key).catch(() => undefined);
    }
  });

  it("accepts presigned PUT + headObject + 64-byte magic check for WebP and ftypmif1 AVIF", async () => {
    const webpBytes = new Uint8Array([
      ...asciiBytes("RIFF"),
      0x24,
      0x00,
      0x00,
      0x00,
      ...asciiBytes("WEBP"),
      ...asciiBytes("VP8 "),
      0x00,
      0x00,
      0x00,
      0x00,
    ]);
    const webpKey = buildTenantStorageKey(tenantA, "product", "image/webp");
    cleanupKeys.push(webpKey);

    const uploadUrl = await adapter.createPresignedUploadUrl({
      key: webpKey,
      contentType: "image/webp",
      contentLength: webpBytes.byteLength,
    });

    const putResp = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": "image/webp",
        "Content-Length": String(webpBytes.byteLength),
      },
      body: webpBytes,
    });
    expect(putResp.ok).toBe(true);

    const head = await adapter.headObject(webpKey);
    expect(head).not.toBeNull();
    expect(head?.contentLength).toBe(webpBytes.byteLength);

    const probe = await adapter.getObjectRange(
      webpKey,
      0,
      MAGIC_BYTE_PROBE_END,
    );
    expect(verifyImageMagicBytes(probe, "image/webp")).toEqual({
      ok: true,
      detectedMime: "image/webp",
    });

    // Also verify ftypmif1 AVIF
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
    const avifKey = buildTenantStorageKey(tenantA, "logo", "image/avif");
    cleanupKeys.push(avifKey);
    const avifUrl = await adapter.createPresignedUploadUrl({
      key: avifKey,
      contentType: "image/avif",
      contentLength: avifMif1.byteLength,
    });
    const avifPut = await fetch(avifUrl, {
      method: "PUT",
      headers: {
        "Content-Type": "image/avif",
        "Content-Length": String(avifMif1.byteLength),
      },
      body: avifMif1,
    });
    expect(avifPut.ok).toBe(true);
    const avifProbe = await adapter.getObjectRange(
      avifKey,
      0,
      MAGIC_BYTE_PROBE_END,
    );
    expect(verifyImageMagicBytes(avifProbe, "image/avif")).toEqual({
      ok: true,
      detectedMime: "image/avif",
    });
  });

  it("deletes spoofed PNG payload and rejects > 5MB or cross-tenant keys", async () => {
    const spoofedKey = buildTenantStorageKey(tenantA, "product", "image/png");
    const spoofedBytes = new Uint8Array(asciiBytes("this is plain text, not png"));

    const uploadUrl = await adapter.createPresignedUploadUrl({
      key: spoofedKey,
      contentType: "image/png",
      contentLength: spoofedBytes.byteLength,
    });
    const putResp = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": "image/png",
        "Content-Length": String(spoofedBytes.byteLength),
      },
      body: spoofedBytes,
    });
    expect(putResp.ok).toBe(true);

    const probe = await adapter.getObjectRange(
      spoofedKey,
      0,
      MAGIC_BYTE_PROBE_END,
    );
    const verified = verifyImageMagicBytes(probe, "image/png");
    expect(verified.ok).toBe(false);

    if (!verified.ok) {
      await adapter.deleteObject(spoofedKey);
    }
    expect(await adapter.headObject(spoofedKey)).toBeNull();

    // > 5MB presign rejected
    await expect(
      adapter.createPresignedUploadUrl({
        key: buildTenantStorageKey(tenantA, "product", "image/jpeg"),
        contentType: "image/jpeg",
        contentLength: MAX_MEDIA_UPLOAD_BYTES + 1,
      }),
    ).rejects.toThrow();

    // Cross-tenant key prefix rejected
    const tenantBKey = buildTenantStorageKey(tenantB, "product", "image/webp");
    expect(isValidTenantStorageKey(tenantBKey, tenantA)).toBe(false);
  });
});
