import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { z } from "zod";
import type { CourierProvider, GatewayProvider } from "@haatghor/shared";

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

function resolveKeyFromEnv(
  envName: string,
  keyOverride?: string,
): Buffer {
  const raw = keyOverride ?? process.env[envName] ?? "";
  return parseHex32ByteKey(raw, envName);
}

function resolveOptionalKeyFromEnv(
  envName: string,
  previousKeyOverride?: string,
): Buffer | null {
  const raw = (previousKeyOverride ?? process.env[envName] ?? "").trim();
  if (!raw) {
    return null;
  }
  return parseHex32ByteKey(raw, envName);
}

function buildCourierVaultAad(
  tenantId: string,
  provider: CourierProvider,
): Buffer {
  const validTenantId = uuidSchema.parse(tenantId);
  return Buffer.from(
    `${validTenantId}:${provider}:${ENVELOPE_VERSION}`,
    "utf8",
  );
}

function buildPaymentVaultAad(
  tenantId: string,
  provider: GatewayProvider,
): Buffer {
  const validTenantId = uuidSchema.parse(tenantId);
  return Buffer.from(
    `${validTenantId}:payment:${provider}:${ENVELOPE_VERSION}`,
    "utf8",
  );
}

function encryptWithAad(
  primaryKeyEnv: string,
  aad: Buffer,
  plaintext: string,
  label: string,
  keyOverride?: string,
): string {
  if (!plaintext) {
    throw new Error(`${label} secret plaintext must be non-empty.`);
  }
  const keyBuf = resolveKeyFromEnv(primaryKeyEnv, keyOverride);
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

function decryptWithAad(
  primaryKeyEnv: string,
  previousKeyEnv: string,
  aad: Buffer,
  envelope: string,
  label: string,
  options?: {
    key?: string | undefined;
    previousKey?: string | undefined;
  },
): string {
  const parts = envelope.split(":");
  if (parts.length !== 4 || parts[0] !== ENVELOPE_VERSION) {
    throw new Error(`Invalid ${label} secret envelope format.`);
  }
  const ivB64 = parts[1] ?? "";
  const tagB64 = parts[2] ?? "";
  const ctB64 = parts[3] ?? "";

  const iv = Buffer.from(ivB64, "base64");
  const authTag = Buffer.from(tagB64, "base64");
  const ciphertext = Buffer.from(ctB64, "base64");

  if (iv.length !== IV_BYTES || authTag.length !== AUTH_TAG_BYTES) {
    throw new Error(`Malformed ${label} secret envelope parameters.`);
  }

  const primaryKey = resolveKeyFromEnv(primaryKeyEnv, options?.key);

  try {
    return decryptWithKey(primaryKey, aad, iv, authTag, ciphertext);
  } catch (primaryError: unknown) {
    const previousKey = resolveOptionalKeyFromEnv(
      previousKeyEnv,
      options?.previousKey,
    );
    if (!previousKey) {
      throw primaryError;
    }
    return decryptWithKey(previousKey, aad, iv, authTag, ciphertext);
  }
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
  return encryptWithAad(
    "COURIER_ENCRYPTION_KEY",
    buildCourierVaultAad(tenantId, provider),
    plaintext,
    "courier",
    keyOverride,
  );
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
    key?: string | undefined;
    previousKey?: string | undefined;
  },
): string {
  return decryptWithAad(
    "COURIER_ENCRYPTION_KEY",
    "COURIER_ENCRYPTION_KEY_PREVIOUS",
    buildCourierVaultAad(tenantId, provider),
    envelope,
    "courier",
    options,
  );
}

/**
 * Encrypts a merchant payment gateway credential using AES-256-GCM bound to
 * `${tenantId}:payment:${provider}:v1` Additional Authenticated Data (AAD).
 */
export function encryptPaymentSecret(
  tenantId: string,
  provider: GatewayProvider,
  plaintext: string,
  keyOverride?: string,
): string {
  return encryptWithAad(
    "PAYMENT_ENCRYPTION_KEY",
    buildPaymentVaultAad(tenantId, provider),
    plaintext,
    "payment",
    keyOverride,
  );
}

/**
 * Decrypts a `v1:<iv>:<tag>:<ct>` payment gateway credential, verifying AAD
 * and falling back to `PAYMENT_ENCRYPTION_KEY_PREVIOUS` during key rotation.
 */
export function decryptPaymentSecret(
  tenantId: string,
  provider: GatewayProvider,
  envelope: string,
  options?: {
    key?: string | undefined;
    previousKey?: string | undefined;
  },
): string {
  return decryptWithAad(
    "PAYMENT_ENCRYPTION_KEY",
    "PAYMENT_ENCRYPTION_KEY_PREVIOUS",
    buildPaymentVaultAad(tenantId, provider),
    envelope,
    "payment",
    options,
  );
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
