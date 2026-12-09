import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import Redis from "ioredis";
import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { SteadfastCourierAdapter } from "@haatghor/courier";
import {
  createDbClient,
  createDbPool,
  type DbClient,
} from "@haatghor/db/client";
import {
  categories,
  deliveryRules,
  orderEvents,
  orderItems,
  orders,
  outboxEvents,
  products,
  productVariants,
  shipments,
  tenantCourierConfigs,
  tenantProfiles,
  tenants,
  user,
} from "@haatghor/db/schema";
import {
  applyCourierTrackingSync,
  claimCourierDispatch,
  createCategory,
  createInitialTenantProfile,
  createProduct,
  createVariant,
  failCourierDispatch,
  finalizeCourierDispatch,
  getCourierSyncContext,
  placeGuestCodOrder,
  provisionTenantStore,
  seedDefaultDeliveryRules,
  transitionMerchantOrder,
  upsertTenantCourierConfig,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";

const TEST_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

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

function toTestDatabaseUrl(connectionString: string, roleLabel: string): string {
  const parsed = new URL(connectionString);
  if (parsed.pathname === "/haatghor" || parsed.pathname === "/") {
    parsed.pathname = "/haatghor_test";
  }
  if (parsed.pathname !== "/haatghor_test") {
    throw new Error(
      `${roleLabel} must target haatghor_test, received "${parsed.pathname}".`,
    );
  }
  return parsed.toString();
}

async function getFreePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => {
          reject(new Error("Port allocation failed."));
        });
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolvePort(port);
      });
    });
  });
}

async function sendHttpRequest(options: {
  port: number;
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}> {
  return new Promise((resolveResponse, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: options.port,
        path: options.path,
        method: options.method ?? "GET",
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
        });
        res.on("end", () => {
          resolveResponse({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

async function runNextBuild(webDir: string): Promise<void> {
  const nextBin = resolve(webDir, "node_modules/next/dist/bin/next");
  await new Promise<void>((resolveBuild, rejectBuild) => {
    const child = spawn(process.execPath, [nextBin, "build"], {
      cwd: webDir,
      env: { ...process.env, NODE_ENV: "production" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", rejectBuild);
    child.on("exit", (code) => {
      if (code === 0) {
        resolveBuild();
        return;
      }
      rejectBuild(new Error(`next build failed:\n${stderr}`));
    });
  });
}

async function startNextServer(options: {
  webDir: string;
  port: number;
  env: Record<string, string>;
}): Promise<{ stop: () => Promise<void> }> {
  const nextBin = resolve(options.webDir, "node_modules/next/dist/bin/next");
  const child: ChildProcess = spawn(
    process.execPath,
    [nextBin, "start", "-p", String(options.port)],
    {
      cwd: options.webDir,
      env: {
        ...process.env,
        ...options.env,
        HOSTNAME: "localhost",
        PORT: String(options.port),
        NODE_ENV: "production",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let logs = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    logs += chunk.toString("utf8");
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    logs += chunk.toString("utf8");
  });

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`next start exited early:\n${logs}`);
    }
    try {
      const res = await sendHttpRequest({
        port: options.port,
        path: "/api/health",
        headers: { Host: `localhost:${String(options.port)}` },
      });
      if (res.status === 200) {
        return {
          stop: async () => {
            if (child.exitCode !== null) return;
            child.kill("SIGTERM");
            await new Promise<void>((resolveStop) => {
              const timer = setTimeout(() => {
                if (child.exitCode === null) child.kill("SIGKILL");
                resolveStop();
              }, 5000);
              child.once("exit", () => {
                clearTimeout(timer);
                resolveStop();
              });
            });
          },
        };
      }
    } catch {
      // Booting
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill("SIGKILL");
  throw new Error(`next start timed out:\n${logs}`);
}

describe("Gate 4B Steadfast Split Dispatch, Proxy API Allowlist & Webhook Ingress", () => {
  const runSuffix = randomUUID().replace(/-/g, "").slice(0, 8);
  const tenantSlug = `sf-int-${runSuffix}`;
  const actorUserId = `sf-actor-${runSuffix}`;
  const webhookSecret = "steadfast-integration-webhook-secret-2026";

  let appPool: Pool;
  let migratorPool: Pool;
  let appDb: DbClient;
  let migratorDb: DbClient;
  let redis: Redis;
  let webPort = 0;
  let webServer: { stop: () => Promise<void> } | null = null;
  let stubServer: http.Server | null = null;
  let stubPort = 0;

  let tenantId = "";
  let variantId = "";

  let nextConsignmentId = 500001;
  let createMode: "normal" | "create_then_503" | "4xx" = "normal";
  let createOrderCallCount = 0;
  const stubParcelsByInvoice = new Map<
    string,
    { consignment_id: number; tracking_code: string; status: string }
  >();

  beforeAll(async () => {
    const repoRoot = resolve(import.meta.dirname, "../..");
    const webDir = resolve(repoRoot, "apps/web");
    loadEnvFallback(resolve(repoRoot, ".env.local"));
    loadEnvFallback(resolve(repoRoot, ".env"));

    stubPort = await getFreePort();
    stubServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const pathname = new URL(
          req.url || "/",
          `http://127.0.0.1:${String(stubPort)}`,
        ).pathname;

        const send = (status: number, body: unknown) => {
          const raw = JSON.stringify(body);
          res.writeHead(status, {
            "Content-Type": "application/json",
            "Content-Length": String(Buffer.byteLength(raw)),
          });
          res.end(raw);
        };

        if (req.method === "POST" && pathname === "/api/v1/create_order") {
          createOrderCallCount += 1;
          const parsed = JSON.parse(
            Buffer.concat(chunks).toString("utf8") || "{}",
          ) as { invoice?: string };
          const invoice = parsed.invoice ?? "";
          if (createMode === "4xx") {
            send(400, { status: 400, message: "Bad address payload" });
            return;
          }
          const cid = nextConsignmentId++;
          const parcel = {
            consignment_id: cid,
            tracking_code: `SF-INT-${String(cid)}`,
            status: "in_review",
          };
          stubParcelsByInvoice.set(invoice, parcel);
          if (createMode === "create_then_503") {
            send(503, { status: 503, message: "Response dropped" });
            return;
          }
          send(200, {
            status: 200,
            consignment: { ...parcel, invoice },
          });
          return;
        }

        if (
          req.method === "GET" &&
          pathname.startsWith("/api/v1/status_by_invoice/")
        ) {
          const invoice = decodeURIComponent(
            pathname.slice("/api/v1/status_by_invoice/".length),
          );
          const parcel = stubParcelsByInvoice.get(invoice);
          if (!parcel) {
            send(404, { status: 404, message: "Not found" });
            return;
          }
          send(200, {
            status: 200,
            delivery_status: parcel.status,
            consignment: parcel,
          });
          return;
        }

        if (
          req.method === "GET" &&
          pathname.startsWith("/api/v1/status_by_cid/")
        ) {
          const cid = decodeURIComponent(
            pathname.slice("/api/v1/status_by_cid/".length),
          );
          const parcel = Array.from(stubParcelsByInvoice.values()).find(
            (p) => String(p.consignment_id) === cid,
          );
          if (!parcel) {
            send(404, { status: 404, message: "Not found" });
            return;
          }
          send(200, {
            status: 200,
            delivery_status: parcel.status,
            consignment: parcel,
          });
          return;
        }

        send(404, { status: 404 });
      });
    });

    await new Promise<void>((resolveListen) => {
      stubServer?.listen(stubPort, "127.0.0.1", resolveListen);
    });

    const appUrl = toTestDatabaseUrl(
      process.env.TEST_DATABASE_URL ??
        process.env.DATABASE_URL ??
        "postgresql://haatghor_app:haatghor_app_dev@localhost:5432/haatghor_test",
      "DATABASE_URL",
    );
    const migratorUrl = toTestDatabaseUrl(
      process.env.TEST_DATABASE_MIGRATOR_URL ??
        process.env.DATABASE_MIGRATOR_URL ??
        "postgresql://haatghor_migrator:haatghor_migrator_dev@localhost:5432/haatghor_test",
      "DATABASE_MIGRATOR_URL",
    );
    const valkeyUrl = process.env.VALKEY_URL ?? "redis://127.0.0.1:6379";

    appPool = createDbPool(appUrl, { max: 5 });
    migratorPool = createDbPool(migratorUrl, { max: 3 });
    appDb = createDbClient(appPool);
    migratorDb = createDbClient(migratorPool);
    redis = new Redis(valkeyUrl, {
      commandTimeout: 250,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
    });

    await migratorDb.insert(user).values({
      id: actorUserId,
      name: "Steadfast Integration Actor",
      email: `${actorUserId}@example.com`,
      emailVerified: true,
    });

    tenantId = await provisionTenantStore(tenantSlug, migratorDb);
    await withTenant(
      tenantId,
      async (tx) => {
        await createInitialTenantProfile(tx, tenantId, {
          displayName: "Steadfast Integration Shop",
          tagline: "Test",
          themePreset: "editorial-minimal",
          accentHex: "#0F172A",
          defaultLocale: "en",
        });
        await seedDefaultDeliveryRules(tx, tenantId);
        const cat = await createCategory(tx, tenantId, {
          slug: "shirts",
          nameEn: "Shirts",
          nameBn: "শার্ট",
          sortOrder: 1,
        });
        const prod = await createProduct(tx, tenantId, {
          categoryId: cat.id,
          slug: "cotton-shirt",
          titleEn: "Cotton Shirt",
          titleBn: "কটন শার্ট",
          descriptionEn: "Comfy",
          descriptionBn: "আরামদায়ক",
          status: "active",
        });
        const variant = await createVariant(tx, tenantId, prod.id, {
          sku: `SF-${runSuffix}`,
          title: "Blue / M",
          optionsJson: {},
          pricePaisa: 120000,
          stockQty: 20,
        });
        variantId = variant.id;
        await upsertTenantCourierConfig(
          tx,
          tenantId,
          {
            provider: "steadfast",
            apiKey: "sf-int-api-key-1234",
            secretKey: "sf-int-secret-key-5678",
            webhookSecret,
            isActive: true,
          },
          { encryptionKey: TEST_ENCRYPTION_KEY },
        );
      },
      { db: appDb },
    );

    await redis.del(`routing:host:${tenantSlug}.localhost`);

    await runNextBuild(webDir);
    webPort = await getFreePort();
    webServer = await startNextServer({
      webDir,
      port: webPort,
      env: {
        DATABASE_URL: appUrl,
        VALKEY_URL: valkeyUrl,
        ROOT_DOMAIN: `localhost:${String(webPort)}`,
        TRUST_PROXY_HEADERS: "false",
        INTERNAL_REVALIDATE_SECRET:
          process.env.INTERNAL_REVALIDATE_SECRET ??
          "ci-test-revalidate-secret-0123456789",
        RECEIPT_TOKEN_SECRET:
          process.env.RECEIPT_TOKEN_SECRET ??
          "test-receipt-secret-key-at-least-32-chars",
        COURIER_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
        STEADFAST_API_BASE_URL: `http://127.0.0.1:${String(stubPort)}/api/v1`,
      },
    });
  }, 180_000);

  afterAll(async () => {
    try {
      if (webServer) {
        await webServer.stop();
      }
      if (stubServer) {
        await new Promise<void>((r) =>
          stubServer?.close(() => {
            r();
          }),
        );
      }
      await redis.del(`routing:host:${tenantSlug}.localhost`);
      await redis.quit();
    } finally {
      if (tenantId) {
        await migratorDb
          .delete(outboxEvents)
          .where(eq(outboxEvents.tenantId, tenantId));
        await migratorDb
          .delete(orderEvents)
          .where(eq(orderEvents.tenantId, tenantId));
        await migratorDb
          .delete(shipments)
          .where(eq(shipments.tenantId, tenantId));
        await migratorDb
          .delete(orderItems)
          .where(eq(orderItems.tenantId, tenantId));
        await migratorDb.delete(orders).where(eq(orders.tenantId, tenantId));
        await migratorDb
          .delete(tenantCourierConfigs)
          .where(eq(tenantCourierConfigs.tenantId, tenantId));
        await migratorDb
          .delete(productVariants)
          .where(eq(productVariants.tenantId, tenantId));
        await migratorDb
          .delete(products)
          .where(eq(products.tenantId, tenantId));
        await migratorDb
          .delete(categories)
          .where(eq(categories.tenantId, tenantId));
        await migratorDb
          .delete(deliveryRules)
          .where(eq(deliveryRules.tenantId, tenantId));
        await migratorDb
          .delete(tenantProfiles)
          .where(eq(tenantProfiles.tenantId, tenantId));
        await migratorDb.delete(tenants).where(eq(tenants.id, tenantId));
      }
      await migratorDb.delete(user).where(eq(user.id, actorUserId));
      await appPool.end();
      await migratorPool.end();
    }
  });

  beforeEach(() => {
    createMode = "normal";
    createOrderCallCount = 0;
    stubParcelsByInvoice.clear();
  });

  it("enforces proxy.ts api host allowlist and webhook pre-DB / anti-enumeration guards", async () => {
    const apiHost = `api.localhost:${String(webPort)}`;
    const storeHost = `${tenantSlug}.localhost:${String(webPort)}`;

    const healthRes = await sendHttpRequest({
      port: webPort,
      path: "/api/health",
      headers: { Host: apiHost },
    });
    expect(healthRes.status).toBe(200);

    const blockedDashboard = await sendHttpRequest({
      port: webPort,
      path: "/api/dashboard/orders",
      headers: { Host: apiHost },
    });
    expect(blockedDashboard.status).toBe(404);

    const blockedStorefront = await sendHttpRequest({
      port: webPort,
      path: "/api/storefront/checkout/cod",
      method: "POST",
      headers: { Host: apiHost, "Content-Type": "application/json" },
      body: "{}",
    });
    expect(blockedStorefront.status).toBe(404);

    const webhookOnStorefront = await sendHttpRequest({
      port: webPort,
      path: `/api/webhooks/courier/steadfast/${tenantId}`,
      method: "POST",
      headers: {
        Host: storeHost,
        Authorization: `Bearer ${webhookSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ invoice: "HG-000001-AAAABBBBCC", status: "delivered" }),
    });
    expect(webhookOnStorefront.status).toBe(404);

    const unknownProvider = await sendHttpRequest({
      port: webPort,
      path: `/api/webhooks/courier/pathao/${tenantId}`,
      method: "POST",
      headers: {
        Host: apiHost,
        Authorization: `Bearer ${webhookSecret}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(unknownProvider.status).toBe(404);

    const badUuid = await sendHttpRequest({
      port: webPort,
      path: "/api/webhooks/courier/steadfast/not-a-uuid",
      method: "POST",
      headers: {
        Host: apiHost,
        Authorization: `Bearer ${webhookSecret}`,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    expect(badUuid.status).toBe(401);
    expect(badUuid.headers["cache-control"]).toBe("no-store");

    const missingBearer = await sendHttpRequest({
      port: webPort,
      path: `/api/webhooks/courier/steadfast/${tenantId}`,
      method: "POST",
      headers: { Host: apiHost, "Content-Type": "application/json" },
      body: "{}",
    });
    expect(missingBearer.status).toBe(401);
    expect(missingBearer.headers["cache-control"]).toBe("no-store");

    const oversized = await sendHttpRequest({
      port: webPort,
      path: `/api/webhooks/courier/steadfast/${tenantId}`,
      method: "POST",
      headers: {
        Host: apiHost,
        Authorization: `Bearer ${webhookSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ pad: "x".repeat(66_000) }),
    });
    expect(oversized.status).toBe(413);
    expect(oversized.headers["cache-control"]).toBe("no-store");

    const unknownTenant = await sendHttpRequest({
      port: webPort,
      path: `/api/webhooks/courier/steadfast/${randomUUID()}`,
      method: "POST",
      headers: {
        Host: apiHost,
        Authorization: `Bearer ${webhookSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ invoice: "HG-000001-AAAABBBBCC", status: "delivered" }),
    });
    const wrongBearer = await sendHttpRequest({
      port: webPort,
      path: `/api/webhooks/courier/steadfast/${tenantId}`,
      method: "POST",
      headers: {
        Host: apiHost,
        Authorization: "Bearer wrong-secret-token",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ invoice: "HG-000001-AAAABBBBCC", status: "delivered" }),
    });
    expect(unknownTenant.status).toBe(401);
    expect(wrongBearer.status).toBe(401);
    expect(unknownTenant.body).toBe(wrongBearer.body);
  });

  it("handles split dispatch 5xx lease recovery via status_by_invoice, webhook 503 Retry-After, and monotonic webhooks", async () => {
    const adapter = new SteadfastCourierAdapter({
      baseUrl: `http://127.0.0.1:${String(stubPort)}/api/v1`,
    });

    const placed = await placeGuestCodOrder(
      tenantId,
      {
        lines: [{ variantId, qty: 1 }],
        deliveryZone: "inside_dhaka",
        couponCode: null,
        idempotencyKey: randomUUID(),
        customerName: "Steadfast Flow Buyer",
        customerPhone: "01711223344",
        deliveryAddress: "Banani Road 11, Dhaka",
        customerNote: "Fragile",
      },
      { db: appDb },
    );

    await withTenant(
      tenantId,
      async (tx) => {
        await transitionMerchantOrder(tx, tenantId, placed.order.id, {
          action: "confirm",
          role: "manager",
          actorUserId,
        });
        await transitionMerchantOrder(tx, tenantId, placed.order.id, {
          action: "pack",
          role: "packer",
          actorUserId,
        });
      },
      { db: appDb },
    );

    // 1. Steadfast creates consignment then drops response (HTTP 503).
    createMode = "create_then_503";
    const claim1 = await withTenant(
      tenantId,
      (tx) =>
        claimCourierDispatch(tx, tenantId, placed.order.id, {
          provider: "steadfast",
          encryptionKey: TEST_ENCRYPTION_KEY,
        }),
      { db: appDb },
    );

    await expect(
      adapter.createConsignment(claim1.credentials, {
        invoice: claim1.order.orderNumber,
        recipientName: claim1.order.customerName,
        recipientPhone: claim1.order.customerPhone,
        recipientAddress: claim1.order.deliveryAddress,
        codAmountBdt: claim1.codAmountBdt,
      }),
    ).rejects.toMatchObject({ statusCode: 502, retryable: true });

    // 2. While lease is active, webhook gets 503 + Retry-After: 5.
    const activeLeaseWebhook = await sendHttpRequest({
      port: webPort,
      path: `/api/webhooks/courier/steadfast/${tenantId}`,
      method: "POST",
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        Authorization: `Bearer ${webhookSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        invoice: placed.order.orderNumber,
        status: "in_transit",
      }),
    });
    expect(activeLeaseWebhook.status).toBe(503);
    expect(activeLeaseWebhook.headers["retry-after"]).toBe("5");

    // 3. Expire lease and recover in place: reconciles via status_by_invoice without creating duplicate consignment!
    await migratorPool.query(
      `UPDATE public.shipments
       SET dispatch_lease_expires_at = now() - interval '5 seconds'
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, claim1.shipmentId],
    );

    const claim2 = await withTenant(
      tenantId,
      (tx) =>
        claimCourierDispatch(tx, tenantId, placed.order.id, {
          provider: "steadfast",
          encryptionKey: TEST_ENCRYPTION_KEY,
        }),
      { db: appDb },
    );
    expect(claim2.needsReconcile).toBe(true);
    expect(claim2.shipmentId).toBe(claim1.shipmentId);

    const reconciledTracking = await adapter.getTrackingStatus(claim2.credentials, {
      kind: "invoice",
      invoice: claim2.order.orderNumber,
    });
    expect(reconciledTracking.found).toBe(true);
    expect(createOrderCallCount).toBe(1);

    if (reconciledTracking.found) {
      const finalized = await withTenant(
        tenantId,
        (tx) =>
          finalizeCourierDispatch(tx, tenantId, {
            orderId: placed.order.id,
            shipmentId: claim2.shipmentId,
            leaseToken: claim2.leaseToken,
            consignmentId: reconciledTracking.consignmentId,
            trackingCode: reconciledTracking.trackingCode,
            remoteStatus: reconciledTracking.status,
            rawPayload: reconciledTracking.rawPayload,
            actorUserId,
          }),
        { db: appDb },
      );
      expect(finalized.order.orderStatus).toBe("shipped");
      expect(finalized.shipment.status).toBe("in_review");
    }

    // 4. Webhook transitions order monotonically to delivered, and stale webhook is idempotent no-op.
    const deliveredWebhook = await sendHttpRequest({
      port: webPort,
      path: `/api/webhooks/courier/steadfast/${tenantId}`,
      method: "POST",
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        Authorization: `Bearer ${webhookSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        consignment_id: stubParcelsByInvoice.get(placed.order.orderNumber)?.consignment_id,
        invoice: placed.order.orderNumber,
        status: "delivered",
        tracking_message: "Delivered to customer",
      }),
    });
    expect(deliveredWebhook.status).toBe(200);
    expect(JSON.parse(deliveredWebhook.body)).toMatchObject({
      ok: true,
      matched: true,
      updated: true,
    });

    const staleWebhook = await sendHttpRequest({
      port: webPort,
      path: `/api/webhooks/courier/steadfast/${tenantId}`,
      method: "POST",
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        Authorization: `Bearer ${webhookSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        invoice: placed.order.orderNumber,
        status: "in_transit",
      }),
    });
    expect(staleWebhook.status).toBe(200);
    expect(JSON.parse(staleWebhook.body)).toMatchObject({
      ok: true,
      matched: true,
      updated: false,
    });

    const [finalOrder] = await migratorDb
      .select()
      .from(orders)
      .where(and(eq(orders.tenantId, tenantId), eq(orders.id, placed.order.id)));
    expect(finalOrder?.orderStatus).toBe("delivered");

    const unmatchedWebhook = await sendHttpRequest({
      port: webPort,
      path: `/api/webhooks/courier/steadfast/${tenantId}`,
      method: "POST",
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        Authorization: `Bearer ${webhookSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        invoice: "HG-999999-DOESNOTEXI",
        status: "delivered",
      }),
    });
    expect(unmatchedWebhook.status).toBe(200);
    expect(JSON.parse(unmatchedWebhook.body)).toMatchObject({
      ok: true,
      matched: false,
      updated: false,
    });

    // 5. Verify 4xx rejection transitions dispatch to dispatch_failed, and subsequent retry succeeds.
    const placed4xx = await placeGuestCodOrder(
      tenantId,
      {
        lines: [{ variantId, qty: 1 }],
        deliveryZone: "inside_dhaka",
        couponCode: null,
        idempotencyKey: randomUUID(),
        customerName: "Reject Retry Buyer",
        customerPhone: "01811223344",
        deliveryAddress: "Gulshan 2, Dhaka",
        customerNote: "",
      },
      { db: appDb },
    );
    await withTenant(
      tenantId,
      async (tx) => {
        await transitionMerchantOrder(tx, tenantId, placed4xx.order.id, {
          action: "confirm",
          role: "owner",
          actorUserId,
        });
        await transitionMerchantOrder(tx, tenantId, placed4xx.order.id, {
          action: "pack",
          role: "owner",
          actorUserId,
        });
      },
      { db: appDb },
    );

    createMode = "4xx";
    const claimReject = await withTenant(
      tenantId,
      (tx) => claimCourierDispatch(tx, tenantId, placed4xx.order.id, { encryptionKey: TEST_ENCRYPTION_KEY }),
      { db: appDb },
    );
    await expect(
      adapter.createConsignment(claimReject.credentials, {
        invoice: claimReject.order.orderNumber,
        recipientName: claimReject.order.customerName,
        recipientPhone: claimReject.order.customerPhone,
        recipientAddress: claimReject.order.deliveryAddress,
        codAmountBdt: claimReject.codAmountBdt,
      }),
    ).rejects.toMatchObject({ isClientRejection: true, statusCode: 422 });

    await withTenant(
      tenantId,
      (tx) =>
        failCourierDispatch(tx, tenantId, {
          orderId: placed4xx.order.id,
          shipmentId: claimReject.shipmentId,
          leaseToken: claimReject.leaseToken,
          errorMessage: "400 Bad address",
          actorUserId,
        }),
      { db: appDb },
    );

    createMode = "normal";
    const claimRetry = await withTenant(
      tenantId,
      (tx) => claimCourierDispatch(tx, tenantId, placed4xx.order.id, { encryptionKey: TEST_ENCRYPTION_KEY }),
      { db: appDb },
    );
    expect(claimRetry.needsReconcile).toBe(true);
    const createdRetry = await adapter.createConsignment(claimRetry.credentials, {
      invoice: claimRetry.order.orderNumber,
      recipientName: claimRetry.order.customerName,
      recipientPhone: claimRetry.order.customerPhone,
      recipientAddress: claimRetry.order.deliveryAddress,
      codAmountBdt: claimRetry.codAmountBdt,
    });
    const syncedContext = await withTenant(
      tenantId,
      async (tx) => {
        await finalizeCourierDispatch(tx, tenantId, {
          orderId: placed4xx.order.id,
          shipmentId: claimRetry.shipmentId,
          leaseToken: claimRetry.leaseToken,
          consignmentId: createdRetry.consignmentId,
          trackingCode: createdRetry.trackingCode,
          remoteStatus: createdRetry.status,
          rawPayload: createdRetry.rawPayload,
          actorUserId,
        });
        return getCourierSyncContext(tx, tenantId, placed4xx.order.id, {
          encryptionKey: TEST_ENCRYPTION_KEY,
        });
      },
      { db: appDb },
    );
    const parcelEntry = stubParcelsByInvoice.get(placed4xx.order.orderNumber);
    if (parcelEntry) {
      parcelEntry.status = "in_transit";
    }
    const pulled = await adapter.getTrackingStatus(syncedContext.credentials, {
      kind: "consignment",
      consignmentId: createdRetry.consignmentId,
    });
    expect(pulled.found).toBe(true);
    if (pulled.found) {
      const syncResult = await withTenant(
        tenantId,
        (tx) =>
          applyCourierTrackingSync(tx, tenantId, {
            orderId: placed4xx.order.id,
            shipmentId: syncedContext.shipment.id,
            nextStatus: pulled.status,
            consignmentId: pulled.consignmentId,
            trackingCode: pulled.trackingCode,
            rawPayload: pulled.rawPayload,
            actorUserId,
          }),
        { db: appDb },
      );
      expect(syncResult.updated).toBe(true);
      expect(syncResult.shipment.status).toBe("in_transit");
    }
  });
});
