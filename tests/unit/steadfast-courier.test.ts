import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CourierApiError,
  mapSteadfastStatus,
  SteadfastCourierAdapter,
} from "@haatghor/courier";

describe("Gate 4 SteadfastCourierAdapter unit & loopback HTTP contract", () => {
  let baseUrl = "";
  let server: ReturnType<typeof createServer>;
  let mode: "ok" | "client_400" | "server_500" | "not_found" = "ok";
  let lastAuthHeaders: { apiKey?: string; secretKey?: string } = {};

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      lastAuthHeaders = {
        ...(typeof req.headers["api-key"] === "string"
          ? { apiKey: req.headers["api-key"] }
          : {}),
        ...(typeof req.headers["secret-key"] === "string"
          ? { secretKey: req.headers["secret-key"] }
          : {}),
      };

      const url = req.url ?? "";
      if (mode === "server_500") {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: "Upstream error" }));
        return;
      }
      if (mode === "client_400") {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: 400, message: "Invalid phone" }));
        return;
      }

      if (req.method === "POST" && url === "/api/v1/create_order") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            status: 200,
            consignment: {
              consignment_id: 991234,
              tracking_code: "SF-TRK-991234",
              invoice: "HG-261208-0000000001",
              status: "in_review",
            },
          }),
        );
        return;
      }

      if (req.method === "GET" && url.startsWith("/api/v1/status_by_invoice/")) {
        if (mode === "not_found") {
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: 404, message: "Not found" }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            status: 200,
            delivery_status: "delivered_approval_pending",
            consignment: {
              consignment_id: 991234,
              tracking_code: "SF-TRK-991234",
              status: "delivered_approval_pending",
            },
          }),
        );
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: 404 }));
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        resolve();
      });
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${String(addr.port)}/api/v1`;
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

  it("maps Steadfast statuses deterministically", () => {
    expect(mapSteadfastStatus("in_review")).toBe("in_review");
    expect(mapSteadfastStatus("pending")).toBe("pending");
    expect(mapSteadfastStatus("hold")).toBe("hold");
    expect(mapSteadfastStatus("partial_delivered")).toBe("partial_delivered");
    expect(mapSteadfastStatus("delivered_approval_pending")).toBe("in_transit");
    expect(mapSteadfastStatus("cancelled_approval_pending")).toBe("in_transit");
    expect(mapSteadfastStatus("delivered")).toBe("delivered");
    expect(mapSteadfastStatus("cancelled")).toBe("cancelled");
    expect(mapSteadfastStatus("returned")).toBe("returned");
    expect(mapSteadfastStatus("unknown")).toBe("in_transit");
  });

  it("creates consignment and queries tracking over real loopback HTTP", async () => {
    mode = "ok";
    const adapter = new SteadfastCourierAdapter({ baseUrl });
    const creds = { apiKey: "api-key-123456", secretKey: "sec-key-654321" };

    const created = await adapter.createConsignment(creds, {
      invoice: "HG-261208-0000000001",
      recipientName: "Rafi Ahmed",
      recipientPhone: "01711223344",
      recipientAddress: "Mirpur 10, Dhaka",
      codAmountBdt: 851,
    });

    expect(created.consignmentId).toBe("991234");
    expect(created.trackingCode).toBe("SF-TRK-991234");
    expect(created.status).toBe("in_review");
    expect(lastAuthHeaders).toEqual({
      apiKey: "api-key-123456",
      secretKey: "sec-key-654321",
    });

    const tracked = await adapter.getTrackingStatus(creds, {
      kind: "invoice",
      invoice: "HG-261208-0000000001",
    });
    expect(tracked.found).toBe(true);
    if (tracked.found) {
      expect(tracked.status).toBe("in_transit");
      expect(tracked.consignmentId).toBe("991234");
    }

    mode = "not_found";
    const missing = await adapter.getTrackingStatus(creds, {
      kind: "invoice",
      invoice: "HG-261208-MISSING000",
    });
    expect(missing).toEqual({ found: false });
  });

  it("distinguishes non-retryable 4xx rejections from retryable 5xx failures", async () => {
    const adapter = new SteadfastCourierAdapter({ baseUrl });
    const creds = { apiKey: "api-key-123456", secretKey: "sec-key-654321" };

    mode = "client_400";
    try {
      await adapter.createConsignment(creds, {
        invoice: "HG-261208-0000000002",
        recipientName: "Rafi",
        recipientPhone: "01711223344",
        recipientAddress: "Dhaka",
        codAmountBdt: 100,
      });
      throw new Error("Expected CourierApiError");
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(CourierApiError);
      expect((err as CourierApiError).isClientRejection).toBe(true);
      expect((err as CourierApiError).retryable).toBe(false);
    }

    mode = "server_500";
    try {
      await adapter.createConsignment(creds, {
        invoice: "HG-261208-0000000003",
        recipientName: "Rafi",
        recipientPhone: "01711223344",
        recipientAddress: "Dhaka",
        codAmountBdt: 100,
      });
      throw new Error("Expected CourierApiError");
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(CourierApiError);
      expect((err as CourierApiError).isClientRejection).toBe(false);
      expect((err as CourierApiError).retryable).toBe(true);
    }
  });

  it("verifies webhook Bearer SHA-256 in constant time", () => {
    const adapter = new SteadfastCourierAdapter();
    const secret = "whsec_test_token_12345678";
    const expectedHash = createHash("sha256").update(secret).digest("hex");
    const body = JSON.stringify({
      notification_type: "delivery_status",
      consignment_id: 991234,
      invoice: "HG-261208-0000000001",
      status: "delivered",
      tracking_message: "Delivered to customer",
    });

    const valid = adapter.verifyWebhook(
      { authorization: `Bearer ${secret}` },
      body,
      expectedHash,
    );
    expect(valid.valid).toBe(true);
    expect(valid.event?.status).toBe("delivered");
    expect(valid.event?.consignmentId).toBe("991234");

    const badToken = adapter.verifyWebhook(
      { authorization: "Bearer wrong_token" },
      body,
      expectedHash,
    );
    expect(badToken.valid).toBe(false);

    const missingHeader = adapter.verifyWebhook({}, body, expectedHash);
    expect(missingHeader.valid).toBe(false);
  });
});
