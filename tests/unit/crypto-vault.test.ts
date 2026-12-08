import { describe, expect, it } from "vitest";
import {
  decryptCourierSecret,
  encryptCourierSecret,
  getSecretLast4,
  hashWebhookSecret,
} from "@haatghor/db/service";

const KEY_V1 =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const KEY_V2 =
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
const TENANT_A = "01950000-0000-7000-8000-00000000000a";
const TENANT_B = "01950000-0000-7000-8000-00000000000b";

describe("Gate 4 AES-256-GCM courier secret vault", () => {
  it("encrypts and decrypts with tenant-bound AAD and rejects cross-tenant tampering", () => {
    const ciphertext = encryptCourierSecret(
      TENANT_A,
      "steadfast",
      "sf-api-key-987654321",
      KEY_V1,
    );

    expect(ciphertext.startsWith("v1:")).toBe(true);
    expect(ciphertext).not.toContain("sf-api-key");

    const decrypted = decryptCourierSecret(
      TENANT_A,
      "steadfast",
      ciphertext,
      { key: KEY_V1 },
    );
    expect(decrypted).toBe("sf-api-key-987654321");

    expect(() =>
      decryptCourierSecret(TENANT_B, "steadfast", ciphertext, { key: KEY_V1 }),
    ).toThrow();
  });

  it("supports COURIER_ENCRYPTION_KEY_PREVIOUS fallback during rotation", () => {
    const oldCiphertext = encryptCourierSecret(
      TENANT_A,
      "steadfast",
      "sf-secret-old-1234",
      KEY_V1,
    );

    const decryptedRotated = decryptCourierSecret(
      TENANT_A,
      "steadfast",
      oldCiphertext,
      {
        key: KEY_V2,
        previousKey: KEY_V1,
      },
    );
    expect(decryptedRotated).toBe("sf-secret-old-1234");
  });

  it("rejects invalid key lengths and hashes webhook secrets deterministically", () => {
    expect(() =>
      encryptCourierSecret(TENANT_A, "steadfast", "secret", "too-short"),
    ).toThrow("64-character hex");

    const hash1 = hashWebhookSecret("whsec_super_secret_token_123456");
    const hash2 = hashWebhookSecret("  whsec_super_secret_token_123456  ");
    expect(hash1).toMatch(/^[0-9a-f]{64}$/);
    expect(hash1).toBe(hash2);
    expect(getSecretLast4("whsec_super_secret_token_123456")).toBe("3456");
  });
});
