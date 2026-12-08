import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { z } from "zod";
import type { CourierProvider } from "@haatghor/shared";

const HEX_32_BYTE_KEY_REGEX = /^[0-9a-f]{64}$/i;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const ENVELOPE_VERSION = "v1";
const uuidSchema = z.string().uuid();

function parseHex32ByteKey(rawKey: string, envName: string): Buffer {
  const trimmed = rawKey.trim();
  if (!HEX_32_BYTE_KEY_REGEX.test(trimmed)) {
    throw new Error(
      `${envName} must be configured as a 64-character hex string (32 bytes).`,
    );
  }
  return Buffer.from(trimmed, "hex");
}

function resolvePrimaryKey(keyOverride?: string): Buffer {
  const raw = keyOverride ?? process.env.COURIER_ENCRYPTION_KEY ?? "";
  return parseHex32ByteKey(raw, "COURIER_ENCRYPTION_KEY");
}

function resolvePreviousKey(previousKeyOverride?: string): Buffer | null {
  const raw = (
    previousKeyOverride ??
    process.env.COURIER_ENCRYPTION_KEY_PREVIOUS ??
    ""
  ).trim();
  if (!raw) {
    return null;
  }
  return parseHex32ByteKey(raw, "COURIER_ENCRYPTION_KEY_PREVIOUS");
}

function buildVaultAad(tenantId: string, provider: CourierProvider): Buffer {
  const validTenantId = uuidSchema.parse(tenantId);
  return Buffer.from(
    `${validTenantId}:${provider}:${ENVELOPE_VERSION}`,
    "utf8",
  );
}

function decryptWithKey(
  keyBuf: Buffer,
  aad: Buffer,
  iv: Buffer,
  authTag: Buffer,
  ciphertext: Buffer,
): string {
  const decipher = createDecipheriv("aes-256-gcm", keyBuf, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

/**
 * Encrypts a merchant courier credential using AES-256-GCM bound to
 * `${tenantId}:${provider}:v1` Additional Authenticated Data (AAD).
 */
export function encryptCourierSecret(
  tenantId: string,
  provider: CourierProvider,
  plaintext: string,
  keyOverride?: string,
): string {
  if (!plaintext) {
    throw new Error("Courier secret plaintext must be non-empty.");
  }
  const keyBuf = resolvePrimaryKey(keyOverride);
  const aad = buildVaultAad(tenantId, provider);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", keyBuf, iv);
  cipher.setAAD(aad);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${ENVELOPE_VERSION}:${iv.toString("base64")}:${authTag.toString("base64")}:${ciphertext.toString("base64")}`;
}

/**
 * Decrypts a `v1:<iv>:<tag>:<ct>` courier credential, verifying AAD and falling
 * back to `COURIER_ENCRYPTION_KEY_PREVIOUS` during key rotation.
 */
export function decryptCourierSecret(
  tenantId: string,
  provider: CourierProvider,
  envelope: string,
  options?: {
    key?: string;
    previousKey?: string;
  },
): string {
  const parts = envelope.split(":");
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    throw new Error("Invalid courier secret envelope format.");
  }
  const ivB64 = parts[1] ?? "";
  const tagB64 = parts[2] ?? "";
  const ctB64 = parts[3] ?? "";

  const iv = Buffer.from(ivB64, "base64");
  const authTag = Buffer.from(tagB64, "base64");
  const ciphertext = Buffer.from(ctB64, "base64");

  if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES) {
    throw new Error("Malformed courier secret envelope parameters.");
  }

  const primaryKey = resolvePrimaryKey(options?.key);
  const aad = buildVaultAad(tenantId, provider);

  try {
    return decryptWithKey(primaryKey, aad, iv, authTag, ciphertext);
  } catch (primaryError: unknown) {
    const previousKey = resolvePreviousKey(options?.previousKey);
    if (!previousKey) {
      throw primaryError;
    }
    return decryptWithKey(previousKey, aad, iv, authTag, ciphertext);
  }
}

export function hashWebhookSecret(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) {
    throw new Error("Webhook secret must be non-empty.");
  }
  return createHash("sha256").update(trimmed, "utf8").digest("hex");
}

export function getSecretLast4(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length <= 4) {
    return trimmed.padStart(4, "•");
  }
  return trimmed.slice(-4);
}
