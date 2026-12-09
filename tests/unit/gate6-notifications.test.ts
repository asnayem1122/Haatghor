import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildLatePaymentEmail,
  buildOrderPaymentRejectedSms,
  buildOrderPaymentVerifiedSms,
  buildOrderPlacedSms,
  buildOrderShippedSms,
  buildStaffInvitationEmail,
  maskEmail,
  maskPhone,
  NotificationError,
  ResendEmailAdapter,
  sanitizeGsm7Text,
  SslWirelessSmsAdapter,
  toSslWirelessCsmsId,
} from "@haatghor/notifications";
import {
  getBetterAuthBaseUrl,
  normalizeBdMsisdnTo880,
} from "@haatghor/shared";

interface RecordedRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

describe("Gate 6 @haatghor/notifications & @haatghor/shared helpers", () => {
  let baseUrl = "";
  let server: ReturnType<typeof createServer>;
  const recordedRequests: RecordedRequest[] = [];
  let nextSmsBehavior:
    | { status: number; body: Record<string, unknown> }
    | undefined;
  let nextEmailBehavior:
    | { status: number; body: Record<string, unknown> }
    | undefined;

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const rawBody = Buffer.concat(chunks).toString("utf8");
        let parsedBody: unknown = rawBody;
        try {
          parsedBody = rawBody ? JSON.parse(rawBody) : {};
        } catch {
          parsedBody = rawBody;
        }

        const url = req.url ?? "/";
        recordedRequests.push({
          method: req.method ?? "GET",
          url,
          headers: req.headers,
          body: parsedBody,
        });

        if (url === "/api/v3/send-sms") {
          const behavior = nextSmsBehavior ?? {
            status: 200,
            body: {
              status: "SUCCESS",
              status_code: 200,
              error_message: "",
              smsinfo: [{ reference_id: "sms-ref-1", sms_status: "SUCCESS" }],
            },
          };
          nextSmsBehavior = undefined;
          res.writeHead(behavior.status, {
            "Content-Type": "application/json",
          });
          res.end(JSON.stringify(behavior.body));
          return;
        }

        if (url === "/emails") {
          const behavior = nextEmailBehavior ?? {
            status: 200,
            body: { id: "resend-msg-123" },
          };
          nextEmailBehavior = undefined;
          res.writeHead(behavior.status, {
            "Content-Type": "application/json",
          });
          res.end(JSON.stringify(behavior.body));
          return;
        }

        res.writeHead(404);
        res.end("Not found");
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        resolve();
      });
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Failed to bind loopback test HTTP server.");
    }
    baseUrl = `http://127.0.0.1:${String(addr.port)}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  });

  it("normalizes BD MSISDNs to 8801XXXXXXXXX and resolves canonical Better Auth base URLs", () => {
    expect(normalizeBdMsisdnTo880("01711123456")).toBe("8801711123456");
    expect(normalizeBdMsisdnTo880("+880 1812-345678")).toBe("8801812345678");
    expect(normalizeBdMsisdnTo880("8801911223344")).toBe("8801911223344");
    expect(normalizeBdMsisdnTo880("01211123456")).toBeNull();
    expect(normalizeBdMsisdnTo880("invalid")).toBeNull();

    expect(getBetterAuthBaseUrl()).toBe("http://app.localhost:3000");
    expect(getBetterAuthBaseUrl("haatghor.com.bd")).toBe(
      "http://app.haatghor.com.bd",
    );
    expect(
      getBetterAuthBaseUrl("haatghor.com.bd", "https://app.haatghor.com.bd///"),
    ).toBe("https://app.haatghor.com.bd");
    expect(
      getBetterAuthBaseUrl({
        BETTER_AUTH_URL: "https://merchant.haatghor.com.bd/",
        ROOT_DOMAIN: "haatghor.com.bd",
      }),
    ).toBe("https://merchant.haatghor.com.bd");
  });

  it("derives <= 20 alphanumeric csms_id from outboxEventId and masks PII", () => {
    const csmsId = toSslWirelessCsmsId("0193b5a1-7c22-7f01-9abc-1234567890ef");
    expect(csmsId).toBe("0193b5a17c227f019abc");
    expect(csmsId).toMatch(/^[A-Za-z0-9]{1,20}$/);

    expect(() => toSslWirelessCsmsId("---")).toThrow(NotificationError);
    expect(maskEmail("owner@kalamcrafts.com")).toBe("o•••@kalamcrafts.com");
    expect(maskEmail("a@b.co")).toBe("•@b.co");
    expect(maskPhone("01711123456")).toBe("017••••3456");
  });

  it("sanitizes GSM-7 SMS templates, applies Haatghor fallback, enforces <= 160 chars, and escapes HTML emails", () => {
    expect(sanitizeGsm7Text("কলম ৳100 🎉 Hello\nWorld!")).toBe(
      "100 Hello World!",
    );

    const placed = buildOrderPlacedSms({
      storeName: "কলম বাংলা",
      orderNumber: "HG-261209-ABCDEF1234",
      totalPaisa: 155_000,
    });
    expect(placed).toBe(
      "[Haatghor] Order HG-261209-ABCDEF1234 confirmed. Total: BDT 1,550.",
    );
    expect(placed.length).toBeLessThanOrEqual(160);

    const longStoreSms = buildOrderPaymentRejectedSms({
      storeName: "A".repeat(200),
      orderNumber: "HG-261209-0001",
    });
    expect(longStoreSms.length).toBeLessThanOrEqual(160);

    expect(
      buildOrderPaymentVerifiedSms({
        storeName: "Kalam Crafts",
        orderNumber: "HG-261209-0002",
      }),
    ).toBe("[Kalam Crafts] Payment verified for order HG-261209-0002.");

    expect(
      buildOrderShippedSms({
        storeName: "Kalam",
        orderNumber: "HG-261209-0003",
        trackingCode: "TRK-99",
        consignmentId: "CON-88",
      }),
    ).toBe("[Kalam] Order HG-261209-0003 shipped. Track: TRK-99.");

    expect(
      buildOrderShippedSms({
        storeName: "Kalam",
        orderNumber: "HG-261209-0004",
        trackingCode: null,
        consignmentId: "CON-88",
      }),
    ).toBe("[Kalam] Order HG-261209-0004 shipped. Track: CON-88.");

    const lateEmail = buildLatePaymentEmail({
      storeName: "<script>alert(1)</script> & Co",
      orderNumber: "HG-261209-LATE1",
      orderId: "order-uuid-1",
      totalPaisa: 250_000,
      appBaseUrl: "https://app.haatghor.com.bd/",
    });
    expect(lateEmail.subject).toContain("HG-261209-LATE1");
    expect(lateEmail.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp; Co");
    expect(lateEmail.html).toContain("https://app.haatghor.com.bd/orders/order-uuid-1");
    expect(lateEmail.text).toContain("BDT 2,500");

    const inviteEmail = buildStaffInvitationEmail({
      storeName: "Kalam & Sons",
      role: "manager",
      invitationId: "inv-123",
      baseUrl: "http://app.localhost:3000/",
    });
    expect(inviteEmail.subject).toBe("[Kalam & Sons] You are invited as manager");
    expect(inviteEmail.html).toContain("Kalam &amp; Sons");
    expect(inviteEmail.html).toContain("http://app.localhost:3000/invite/inv-123");
  });

  it("dispatches SslWirelessSmsAdapter requests and classifies retryable vs non-retryable errors", async () => {
    const adapter = new SslWirelessSmsAdapter({
      apiBaseUrl: baseUrl,
      apiKey: "ssl-token-123",
      senderId: "HAATGHOR",
    });

    const okResult = await adapter.sendSms({
      toPhone: "01711-123456",
      text: "[Kalam] Order HG-1 confirmed. Total: BDT 500.",
      outboxEventId: "0193b5a1-7c22-7f01-9abc-1234567890ef",
    });
    expect(okResult).toEqual({
      csmsId: "0193b5a17c227f019abc",
      msisdn: "8801711123456",
      providerMessageId: "sms-ref-1",
    });

    const lastReq = recordedRequests[recordedRequests.length - 1];
    expect(lastReq?.url).toBe("/api/v3/send-sms");
    expect(lastReq?.body).toEqual({
      api_token: "ssl-token-123",
      sid: "HAATGHOR",
      msisdn: "8801711123456",
      sms: "[Kalam] Order HG-1 confirmed. Total: BDT 500.",
      csms_id: "0193b5a17c227f019abc",
    });

    // Invalid MSISDN fails non-retryably before hitting network
    const countBeforeInvalid = recordedRequests.length;
    await expect(
      adapter.sendSms({
        toPhone: "01200000000",
        text: "Hello",
        outboxEventId: "0193b5a1-7c22-7f01-9abc-1234567890ef",
      }),
    ).rejects.toMatchObject({ retryable: false, code: "INVALID_MSISDN" });
    expect(recordedRequests.length).toBe(countBeforeInvalid);

    // HTTP 200 with SSLWireless 400x error body -> retryable: false
    nextSmsBehavior = {
      status: 200,
      body: {
        status: "FAILED",
        status_code: 4005,
        error_message: "Invalid MSISDN",
      },
    };
    await expect(
      adapter.sendSms({
        toPhone: "01711123456",
        text: "Hello",
        outboxEventId: "0193b5a1-7c22-7f01-9abc-1234567890ef",
      }),
    ).rejects.toMatchObject({ retryable: false, statusCode: 4005 });

    // HTTP 422 -> retryable: false
    nextSmsBehavior = { status: 422, body: { status: "FAILED", status_code: 422 } };
    await expect(
      adapter.sendSms({
        toPhone: "01711123456",
        text: "Hello",
        outboxEventId: "0193b5a1-7c22-7f01-9abc-1234567890ef",
      }),
    ).rejects.toMatchObject({ retryable: false, statusCode: 422 });

    // HTTP 503 -> retryable: true
    nextSmsBehavior = { status: 503, body: { error: "unavailable" } };
    await expect(
      adapter.sendSms({
        toPhone: "01711123456",
        text: "Hello",
        outboxEventId: "0193b5a1-7c22-7f01-9abc-1234567890ef",
      }),
    ).rejects.toMatchObject({ retryable: true, statusCode: 503 });
  });

  it("dispatches ResendEmailAdapter with Bearer auth + Idempotency-Key and classifies errors", async () => {
    const adapter = new ResendEmailAdapter({
      apiBaseUrl: baseUrl,
      apiKey: "re_test_key_123",
      fromEmail: "Haatghor <no-reply@haatghor.com.bd>",
    });

    const result = await adapter.sendEmail({
      toEmail: "merchant@kalam.example",
      subject: "[Kalam] Invite",
      html: "<p>Hello</p>",
      text: "Hello",
      idempotencyKey: "0193b5a1-7c22-7f01-9abc-1234567890ef",
    });
    expect(result).toEqual({ providerMessageId: "resend-msg-123" });

    const lastReq = recordedRequests[recordedRequests.length - 1];
    expect(lastReq?.url).toBe("/emails");
    expect(lastReq?.headers.authorization).toBe("Bearer re_test_key_123");
    expect(lastReq?.headers["idempotency-key"]).toBe(
      "0193b5a1-7c22-7f01-9abc-1234567890ef",
    );

    // Invalid email -> retryable: false
    await expect(
      adapter.sendEmail({
        toEmail: "not-an-email",
        subject: "Test",
        html: "<p>Hi</p>",
        text: "Hi",
        idempotencyKey: "evt-1",
      }),
    ).rejects.toMatchObject({ retryable: false, code: "INVALID_EMAIL" });

    // HTTP 400 -> retryable: false
    nextEmailBehavior = { status: 400, body: { message: "Bad request" } };
    await expect(
      adapter.sendEmail({
        toEmail: "merchant@kalam.example",
        subject: "Test",
        html: "<p>Hi</p>",
        text: "Hi",
        idempotencyKey: "evt-2",
      }),
    ).rejects.toMatchObject({ retryable: false, statusCode: 400 });

    // HTTP 429 -> retryable: true
    nextEmailBehavior = { status: 429, body: { message: "Rate limited" } };
    await expect(
      adapter.sendEmail({
        toEmail: "merchant@kalam.example",
        subject: "Test",
        html: "<p>Hi</p>",
        text: "Hi",
        idempotencyKey: "evt-3",
      }),
    ).rejects.toMatchObject({ retryable: true, statusCode: 429 });
  });
});
