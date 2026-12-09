import { describe, expect, it } from "vitest";
import {
  decryptCourierSecret,
  decryptPaymentSecret,
  encryptCourierSecret,
  encryptPaymentSecret,
} from "@haatghor/db/service";

const PAYMENT_KEY_V1 =
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
const PAYMENT_KEY_V2 =
  "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
const COURIER_KEY_V1 =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const TENANT_A = "01950000-0000-7000-8000-00000000000a";
const TENANT_B = "01950000-0000-7000-8000-00000000000b";

describe("Gate 5 AES-256-GCM payment secret vault", () => {
  it("encrypts and decrypts with tenant-bound payment AAD and rejects cross-tenant AAD", () => {
    const ciphertext = encryptPaymentSecret(
      TENANT_A,
      "sslcommerz",
      "ssl_store_passwd_secret",
      PAYMENT_KEY_V1,
    );

    expect(ciphertext.startsWith("v1:")).toBe(true);
    expect(ciphertext).not.toContain("ssl_store_passwd");

    const decrypted = decryptPaymentSecret(
      TENANT_A,
      "sslcommerz",
      ciphertext,
      { key: PAYMENT_KEY_V1 },
    );
    expect(decrypted).toBe("ssl_store_passwd_secret");

    expect(() =>
      decryptPaymentSecret(TENANT_B, "sslcommerz", ciphertext, {
        key: PAYMENT_KEY_V1,
      }),
    ).toThrow();
  });

  it("isolates payment AAD domain from courier AAD domain even if key bytes match", () => {
    const courierCiphertext = encryptCourierSecret(
      TENANT_A,
      "steadfast",
      "shared-secret-value",
      COURIER_KEY_V1,
    );

    expect(() =>
      decryptPaymentSecret(TENANT_A, "sslcommerz", courierCiphertext, {
        key: COURIER_KEY_V1,
      }),
    ).toThrow();

    const paymentCiphertext = encryptPaymentSecret(
      TENANT_A,
      "sslcommerz",
      "shared-secret-value",
      COURIER_KEY_V1,
    );

    expect(() =>
      decryptCourierSecret(TENANT_A, "steadfast", paymentCiphertext, {
        key: COURIER_KEY_V1,
      }),
    ).toThrow();
  });

  it("supports PAYMENT_ENCRYPTION_KEY_PREVIOUS fallback during rotation", () => {
    const oldCiphertext = encryptPaymentSecret(
      TENANT_A,
      "sslcommerz",
      "rotated-store-passwd-9999",
      PAYMENT_KEY_V1,
    );

    expect(() =>
      decryptPaymentSecret(TENANT_A, "sslcommerz", oldCiphertext, {
        key: PAYMENT_KEY_V2,
      }),
    ).toThrow();

    const rotatedDecrypted = decryptPaymentSecret(
      TENANT_A,
      "sslcommerz",
      oldCiphertext,
      {
        key: PAYMENT_KEY_V2,
        previousKey: PAYMENT_KEY_V1,
      },
    );
    expect(rotatedDecrypted).toBe("rotated-store-passwd-9999");
  });

  it("rejects invalid payment encryption key lengths", () => {
    expect(() =>
      encryptPaymentSecret(TENANT_A, "sslcommerz", "secret", "bad-key"),
    ).toThrow("64-character hex");
  });
});
