import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  formatPaisaToBdtDecimal,
  parseBdtDecimalToPaisa,
  PaymentGatewayError,
  resolveSslCommerzBaseUrl,
  SslCommerzAdapter,
} from "@haatghor/payments";

function signSslCommerzPayload(
  fields: Record<string, string>,
  storePasswd: string,
): Record<string, string> {
  const verifyKey = Object.keys(fields).join(",");
  const hashMap = new Map<string, string>(Object.entries(fields));
  hashMap.set(
    "store_passwd",
    createHash("md5").update(storePasswd, "utf8").digest("hex"),
  );
  const canonical = Array.from(hashMap.keys())
    .sort()
    .map((key) => `${key}=${hashMap.get(key) ?? ""}`)
    .join("&");
  const verifySign = createHash("md5").update(canonical, "utf8").digest("hex");
  return {
    ...fields,
    verify_key: verifyKey,
    verify_sign: verifySign,
  };
}

describe("Gate 5 SslCommerzAdapter unit & loopback HTTP contract", () => {
  let baseUrl = "";
  let server: ReturnType<typeof createServer>;
  let mode: "ok" | "invalid_tx" | "client_400" | "server_503" | "slow" = "ok";
  let lastInitForm: URLSearchParams | null = null;

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");

      if (mode === "slow") {
        setTimeout(() => {
          if (!res.destroyed) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ status: "SUCCESS" }));
          }
        }, 400);
        return;
      }

      if (mode === "server_503") {
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: "Gateway unavailable" }));
        return;
      }

      if (mode === "client_400") {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "FAILED", failedreason: "Invalid store" }));
        return;
      }

      if (req.method === "POST" && url.pathname === "/gwprocess/v4/api.php") {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
        });
        req.on("end", () => {
          lastInitForm = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              status: "SUCCESS",
              sessionkey: "SESS-KEY-001",
              GatewayPageURL: `${baseUrl}/pay/SESS-KEY-001`,
            }),
          );
        });
        return;
      }

      if (
        req.method === "GET" &&
        url.pathname === "/validator/api/validationserverAPI.php"
      ) {
        const valId = url.searchParams.get("val_id") ?? "";
        res.writeHead(200, { "Content-Type": "application/json" });
        if (mode === "invalid_tx") {
          res.end(
            JSON.stringify({
              status: "INVALID_TRANSACTION",
              tran_id: "HG-261209-TEST000001",
              val_id: valId,
              amount: "1250.50",
              currency: "BDT",
            }),
          );
          return;
        }
        res.end(
          JSON.stringify({
            status: "VALID",
            tran_id: "HG-261209-TEST000001",
            val_id: valId,
            amount: "1250.50",
            currency: "BDT",
            bank_tran_id: "BANK-12345",
            card_type: "BKASH-BKash",
          }),
        );
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "NOT_FOUND" }));
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        resolve();
      });
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${String(addr.port)}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });
  });

  it("parses and formats BDT amounts in exact integer paisa without float math", () => {
    expect(parseBdtDecimalToPaisa("1250.50")).toBe(125_050);
    expect(parseBdtDecimalToPaisa("19.99")).toBe(1999);
    expect(parseBdtDecimalToPaisa("500")).toBe(50_000);
    expect(parseBdtDecimalToPaisa("500.5")).toBe(50_050);
    expect(parseBdtDecimalToPaisa(0.1)).toBe(10);
    expect(formatPaisaToBdtDecimal(125_050)).toBe("1250.50");
    expect(formatPaisaToBdtDecimal(50_000)).toBe("500.00");

    expect(() => parseBdtDecimalToPaisa("12.345")).toThrow();
    expect(() => parseBdtDecimalToPaisa("-10.00")).toThrow();
    expect(() => parseBdtDecimalToPaisa("not-a-number")).toThrow();
  });

  it("resolves sandbox/live URLs with SSLCOMMERZ_API_BASE_URL override", () => {
    const prevEnv = process.env.SSLCOMMERZ_API_BASE_URL;
    try {
      delete process.env.SSLCOMMERZ_API_BASE_URL;
      expect(resolveSslCommerzBaseUrl(true)).toBe(
        "https://sandbox.sslcommerz.com",
      );
      expect(resolveSslCommerzBaseUrl(false)).toBe(
        "https://securepay.sslcommerz.com",
      );

      process.env.SSLCOMMERZ_API_BASE_URL = "http://127.0.0.1:4020/";
      expect(resolveSslCommerzBaseUrl(false)).toBe("http://127.0.0.1:4020");
      expect(resolveSslCommerzBaseUrl(true, "http://127.0.0.1:9999/")).toBe(
        "http://127.0.0.1:9999",
      );
    } finally {
      if (prevEnv === undefined) {
        delete process.env.SSLCOMMERZ_API_BASE_URL;
      } else {
        process.env.SSLCOMMERZ_API_BASE_URL = prevEnv;
      }
    }
  });

  it("verifies SSLCommerz IPN MD5 signatures in constant time", () => {
    const adapter = new SslCommerzAdapter();
    const storePasswd = "test_store_passwd_123";
    const signed = signSslCommerzPayload(
      {
        tran_id: "HG-261209-TEST000001",
        val_id: "VAL-123456",
        amount: "1250.50",
        currency: "BDT",
        status: "VALID",
      },
      storePasswd,
    );

    expect(adapter.verifyIpnSignature({ payload: signed, storePasswd })).toBe(
      true,
    );

    expect(
      adapter.verifyIpnSignature({
        payload: { ...signed, amount: "100.00" },
        storePasswd,
      }),
    ).toBe(false);

    expect(
      adapter.verifyIpnSignature({
        payload: signed,
        storePasswd: "wrong_passwd",
      }),
    ).toBe(false);

    expect(
      adapter.verifyIpnSignature({
        payload: { ...signed, verify_sign: "not-hex" },
        storePasswd,
      }),
    ).toBe(false);
  });

  it("initializes sessions and validates transactions over loopback HTTP", async () => {
    mode = "ok";
    const adapter = new SslCommerzAdapter({ baseUrl, timeoutMs: 2000 });
    const creds = {
      storeId: "store_test_1",
      storePasswd: "passwd_test_1",
      isSandbox: true,
    };

    const session = await adapter.initSession(creds, {
      tranId: "HG-261209-TEST000001",
      amountPaisa: 125_050,
      successUrl: "http://kalam.localhost:3000/api/storefront/payments/sslcommerz/return?outcome=success",
      failUrl: "http://kalam.localhost:3000/api/storefront/payments/sslcommerz/return?outcome=fail",
      cancelUrl: "http://kalam.localhost:3000/api/storefront/payments/sslcommerz/return?outcome=cancel",
      ipnUrl: "http://api.localhost:3000/api/webhooks/payment/sslcommerz/tenant-1",
      customerName: "Arif Hasan",
      customerPhone: "01711223344",
      customerAddress: "Dhanmondi, Dhaka",
      productName: "Cotton Panjabi",
    });

    expect(session.sessionKey).toBe("SESS-KEY-001");
    expect(session.gatewayPageUrl).toBe(`${baseUrl}/pay/SESS-KEY-001`);
    expect(lastInitForm?.get("total_amount")).toBe("1250.50");
    expect(lastInitForm?.get("currency")).toBe("BDT");
    expect(lastInitForm?.get("tran_id")).toBe("HG-261209-TEST000001");

    const validResult = await adapter.validateTransaction(creds, "VAL-123456");
    expect(validResult).toMatchObject({
      valid: true,
      status: "VALID",
      tranId: "HG-261209-TEST000001",
      valId: "VAL-123456",
      amountPaisa: 125_050,
      currency: "BDT",
      bankTranId: "BANK-12345",
      cardType: "BKASH-BKash",
    });

    mode = "invalid_tx";
    const invalidResult = await adapter.validateTransaction(creds, "VAL-BAD");
    expect(invalidResult.valid).toBe(false);
    expect(invalidResult.status).toBe("INVALID_TRANSACTION");
  });

  it("handles 4xx rejections, 5xx retryable errors, and request timeouts", async () => {
    const adapter = new SslCommerzAdapter({ baseUrl, timeoutMs: 120 });
    const creds = {
      storeId: "store_test_1",
      storePasswd: "passwd_test_1",
      isSandbox: true,
    };

    mode = "client_400";
    await expect(adapter.validateTransaction(creds, "VAL-400")).rejects.toMatchObject(
      {
        name: "PaymentGatewayError",
        isClientRejection: true,
        retryable: false,
      },
    );

    mode = "server_503";
    try {
      await adapter.validateTransaction(creds, "VAL-503");
      throw new Error("Expected PaymentGatewayError");
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(PaymentGatewayError);
      expect((error as PaymentGatewayError).retryable).toBe(true);
    }

    mode = "slow";
    try {
      await adapter.validateTransaction(creds, "VAL-SLOW");
      throw new Error("Expected timeout error");
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(PaymentGatewayError);
      expect((error as PaymentGatewayError).retryable).toBe(true);
    }
  });
});
