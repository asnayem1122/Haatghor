import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import Redis from "ioredis";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDbClient,
  createDbPool,
  type DbClient,
} from "@haatghor/db/client";
import {
  categories,
  deliveryRules,
  domains,
  orderEvents,
  orderItems,
  orders,
  outboxEvents,
  products,
  productVariants,
  shipments,
  tenantCourierConfigs,
  tenantGatewayConfigs,
  tenantPaymentConfigs,
  tenantProfiles,
  tenants,
} from "@haatghor/db/schema";
import {
  createCategory,
  createInitialTenantProfile,
  createPendingDomain,
  createProduct,
  createVariant,
  enqueueOutboxEvent,
  placeGuestByogOrder,
  provisionTenantStore,
  seedDefaultDeliveryRules,
  upsertTenantGatewayConfig,
  verifyTenantDomain,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { buildHostCacheKey } from "@haatghor/shared";

interface HttpResponseResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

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
      `${roleLabel} must target haatghor_test, got "${parsed.pathname}".`,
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
          reject(new Error("Failed to allocate TCP port."));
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
}): Promise<HttpResponseResult> {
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
        res.on("data", (c: Buffer) => chunks.push(c));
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

async function waitForHttpReady(
  port: number,
  path: string,
  child: ChildProcess,
  hostHeader?: string,
): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Process exited early with code ${String(child.exitCode)}`);
    }
    try {
      const res = await sendHttpRequest({
        port,
        path,
        ...(hostHeader ? { headers: { Host: hostHeader } } : {}),
      });
      if (res.status === 200) {
        return;
      }
    } catch {
      // Waiting for readiness
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for http://127.0.0.1:${String(port)}${path}`);
}

async function stopChild(child: ChildProcess | null): Promise<number | null> {
  if (!child || child.exitCode !== null) {
    return child?.exitCode ?? null;
  }
  child.kill("SIGTERM");
  return new Promise<number | null>((resolveStop) => {
    const timer = setTimeout(() => {
      if (child.exitCode === null) {
        child.kill("SIGKILL");
      }
      resolveStop(child.exitCode);
    }, 5000);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolveStop(code);
    });
  });
}

async function runCommand(cmd: string, args: string[], cwd: string): Promise<void> {
  await new Promise<void>((resolveCmd, rejectCmd) => {
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, NODE_ENV: "production" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (c: Buffer) => {
      stderr += c.toString("utf8");
    });
    child.on("error", rejectCmd);
    child.on("exit", (code) => {
      if (code === 0) {
        resolveCmd();
      } else {
        rejectCmd(new Error(`${cmd} ${args.join(" ")} failed (${String(code)}):\n${stderr}`));
      }
    });
  });
}

function signSslCommerzFields(
  fields: Record<string, string>,
  storePasswd: string,
): Record<string, string> {
  const verifyKey = Object.keys(fields).join(",");
  const map = new Map(Object.entries(fields));
  map.set(
    "store_passwd",
    createHash("md5").update(storePasswd, "utf8").digest("hex"),
  );
  const canonical = Array.from(map.keys())
    .sort()
    .map((k) => `${k}=${map.get(k) ?? ""}`)
    .join("&");
  const verifySign = createHash("md5").update(canonical, "utf8").digest("hex");
  return {
    ...fields,
    verify_key: verifyKey,
    verify_sign: verifySign,
  };
}

describe("Gate 5 Integration: Worker Outbox/Reaper, BYOG Checkout/Return/IPN, Custom Domains & TLS Ask", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 8);
  const kalamSlug = `g5-int-kalam-${suffix}`;
  const suspendedSlug = `g5-int-susp-${suffix}`;
  const tlsSecret = "int-tls-ask-secret-at-least-32-chars-012345";
  const paymentKey =
    "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
  const storeId = `kalam_int_${suffix}`;
  const storePasswd = `kalam_pw_${suffix}`;

  let appPool: Pool;
  let migratorPool: Pool;
  let appDb: DbClient;
  let migratorDb: DbClient;
  let redis: Redis;

  let webPort = 0;
  let workerPort = 0;
  let sslStubPort = 0;
  let dnsHttpPort = 0;
  let dnsUdpPort = 0;

  let sslStubChild: ChildProcess | null = null;
  let dnsStubChild: ChildProcess | null = null;
  let workerChild: ChildProcess | null = null;
  let webChild: ChildProcess | null = null;

  let kalamId = "";
  let suspendedId = "";
  let variantId = "";

  beforeAll(async () => {
    const repoRoot = resolve(import.meta.dirname, "../..");
    const webDir = resolve(repoRoot, "apps/web");
    const workerDir = resolve(repoRoot, "apps/worker");

    loadEnvFallback(resolve(repoRoot, ".env.local"));
    loadEnvFallback(resolve(repoRoot, ".env"));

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

    appPool = createDbPool(appUrl, { max: 8 });
    migratorPool = createDbPool(migratorUrl, { max: 4 });
    appDb = createDbClient(appPool);
    migratorDb = createDbClient(migratorPool);
    redis = new Redis(valkeyUrl, {
      commandTimeout: 500,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
    });

    kalamId = await provisionTenantStore(kalamSlug, migratorDb);
    suspendedId = await provisionTenantStore(suspendedSlug, migratorDb);
    await migratorDb
      .update(tenants)
      .set({ status: "suspended" })
      .where(eq(tenants.id, suspendedId));

    await withTenant(
      kalamId,
      async (tx) => {
        await createInitialTenantProfile(tx, kalamId, {
          displayName: `Kalam Int ${suffix}`,
          tagline: "Integration",
          themePreset: "warm-craft",
          accentHex: "#0F5D45",
          defaultLocale: "en",
        });
        await seedDefaultDeliveryRules(tx, kalamId);
        await upsertTenantGatewayConfig(
          tx,
          kalamId,
          {
            provider: "sslcommerz",
            storeId,
            storePasswd,
            isSandbox: true,
            isActive: true,
          },
          { encryptionKey: paymentKey },
        );
        const cat = await createCategory(tx, kalamId, {
          slug: "shirts",
          nameEn: "Shirts",
        });
        const prod = await createProduct(tx, kalamId, {
          categoryId: cat.id,
          slug: "linen-shirt",
          titleEn: "Linen Shirt",
          status: "active",
        });
        const v = await createVariant(tx, kalamId, prod.id, {
          sku: `G5-INT-${suffix}`,
          title: "Medium",
          pricePaisa: 120_000,
          stockQty: 15,
        });
        variantId = v.id;
      },
      { db: appDb },
    );

    sslStubPort = await getFreePort();
    dnsHttpPort = await getFreePort();
    dnsUdpPort = await getFreePort();
    workerPort = await getFreePort();
    webPort = await getFreePort();

    sslStubChild = spawn(
      process.execPath,
      [resolve(repoRoot, "tests/e2e/sslcommerz-stub.mjs")],
      {
        cwd: repoRoot,
        env: { ...process.env, SSLCOMMERZ_STUB_PORT: String(sslStubPort) },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    await waitForHttpReady(sslStubPort, "/health", sslStubChild);

    dnsStubChild = spawn(
      process.execPath,
      [resolve(repoRoot, "tests/e2e/dns-stub.mjs")],
      {
        cwd: repoRoot,
        env: {
          ...process.env,
          DNS_STUB_PORT: String(dnsUdpPort),
          DNS_STUB_HTTP_PORT: String(dnsHttpPort),
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    await waitForHttpReady(dnsHttpPort, "/health", dnsStubChild);

    const workerRequire = createRequire(resolve(workerDir, "package.json"));
    const esbuild = workerRequire("esbuild") as {
      build: (options: {
        entryPoints: string[];
        platform: "node";
        format: "esm";
        bundle: boolean;
        conditions: string[];
        external: string[];
        outfile: string;
      }) => Promise<unknown>;
    };
    await esbuild.build({
      entryPoints: [resolve(workerDir, "src/index.ts")],
      platform: "node",
      format: "esm",
      bundle: true,
      conditions: ["react-server"],
      external: ["pg", "ioredis", "bullmq", "sharp", "@aws-sdk/*"],
      outfile: resolve(workerDir, "dist/index.js"),
    });

    const nextBin = resolve(webDir, "node_modules/next/dist/bin/next");
    await runCommand(process.execPath, [nextBin, "build"], webDir);

    workerChild = spawn(process.execPath, [resolve(workerDir, "dist/index.js")], {
      cwd: workerDir,
      env: {
        ...process.env,
        DATABASE_URL: appUrl,
        VALKEY_URL: valkeyUrl,
        VALKEY_QUEUE_URL: valkeyUrl,
        PAYMENT_ENCRYPTION_KEY: paymentKey,
        SSLCOMMERZ_API_BASE_URL: `http://127.0.0.1:${String(sslStubPort)}`,
        WORKER_PORT: String(workerPort),
        WORKER_REAPER_INTERVAL_MS: "2000",
        WORKER_OUTBOX_POLL_INTERVAL_MS: "1000",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForHttpReady(workerPort, "/readyz", workerChild);

    webChild = spawn(
      process.execPath,
      [nextBin, "start", "-p", String(webPort)],
      {
        cwd: webDir,
        env: {
          ...process.env,
          NODE_ENV: "production",
          HOSTNAME: "localhost",
          PORT: String(webPort),
          ROOT_DOMAIN: `localhost:${String(webPort)}`,
          TRUST_PROXY_HEADERS: "false",
          DATABASE_URL: appUrl,
          VALKEY_URL: valkeyUrl,
          RECEIPT_TOKEN_SECRET:
            process.env.RECEIPT_TOKEN_SECRET ??
            "int-receipt-secret-key-at-least-32-chars",
          INTERNAL_REVALIDATE_SECRET:
            process.env.INTERNAL_REVALIDATE_SECRET ??
            "int-revalidate-secret-at-least-32-chars",
          INTERNAL_TLS_ASK_SECRET: tlsSecret,
          COURIER_ENCRYPTION_KEY:
            process.env.COURIER_ENCRYPTION_KEY ??
            "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
          PAYMENT_ENCRYPTION_KEY: paymentKey,
          SSLCOMMERZ_API_BASE_URL: `http://127.0.0.1:${String(sslStubPort)}`,
          CUSTOM_DOMAIN_DNS_SERVERS: `127.0.0.1:${String(dnsUdpPort)}`,
          CUSTOM_DOMAIN_CNAME_TARGET: "shops.localhost",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    await waitForHttpReady(
      webPort,
      "/api/health",
      webChild,
      `localhost:${String(webPort)}`,
    );
  }, 180_000);

  afterAll(async () => {
    await stopChild(webChild);
    await stopChild(workerChild);
    await stopChild(sslStubChild);
    await stopChild(dnsStubChild);

    for (const tid of [kalamId, suspendedId]) {
      if (!tid) continue;
      await migratorDb.delete(outboxEvents).where(eq(outboxEvents.tenantId, tid));
      await migratorDb.delete(orderEvents).where(eq(orderEvents.tenantId, tid));
      await migratorDb.delete(shipments).where(eq(shipments.tenantId, tid));
      await migratorDb.delete(orderItems).where(eq(orderItems.tenantId, tid));
      await migratorDb.delete(orders).where(eq(orders.tenantId, tid));
      await migratorDb
        .delete(tenantGatewayConfigs)
        .where(eq(tenantGatewayConfigs.tenantId, tid));
      await migratorDb
        .delete(tenantPaymentConfigs)
        .where(eq(tenantPaymentConfigs.tenantId, tid));
      await migratorDb
        .delete(tenantCourierConfigs)
        .where(eq(tenantCourierConfigs.tenantId, tid));
      await migratorDb.delete(domains).where(eq(domains.tenantId, tid));
      await migratorDb
        .delete(productVariants)
        .where(eq(productVariants.tenantId, tid));
      await migratorDb.delete(products).where(eq(products.tenantId, tid));
      await migratorDb.delete(categories).where(eq(categories.tenantId, tid));
      await migratorDb
        .delete(deliveryRules)
        .where(eq(deliveryRules.tenantId, tid));
      await migratorDb
        .delete(tenantProfiles)
        .where(eq(tenantProfiles.tenantId, tid));
      await migratorDb.delete(tenants).where(eq(tenants.id, tid));
    }

    await redis.quit();
    await appPool.end();
    await migratorPool.end();
  });

  it("verifies worker /healthz, /readyz, and outbox host cache invalidation", async () => {
    const healthz = await sendHttpRequest({ port: workerPort, path: "/healthz" });
    expect(healthz.status).toBe(200);

    const readyz = await sendHttpRequest({ port: workerPort, path: "/readyz" });
    expect(readyz.status).toBe(200);

    const cacheKey = buildHostCacheKey(`stale-${suffix}.example.com`);
    await redis.set(cacheKey, "__MISS__", "EX", 60);

    await withTenant(
      kalamId,
      (tx) =>
        enqueueOutboxEvent(tx, kalamId, {
          eventType: "domain.host_cache.invalidate",
          dedupeKey: `int-cache-${suffix}`,
          payload: {
            hostname: `stale-${suffix}.example.com`,
            reason: "verified",
          },
        }),
      { db: appDb },
    );

    // Wait for worker outbox poller (5s tick) to DEL Valkey key
    const deadline = Date.now() + 12_000;
    let remaining: string | null = "__MISS__";
    while (Date.now() < deadline) {
      remaining = await redis.get(cacheKey);
      if (remaining === null) {
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    expect(remaining).toBeNull();
  });

  it("handles BYOG checkout, 503 replay, cross-site POST return, IPN transient 503 outbox reconciliation, and reaper + late IPN", async () => {
    const idempotencyKey = randomUUID();

    // 1. Verify 503 Retry-After: 2 when gateway_url is null (init in progress)
    const inflightKey = randomUUID();
    const inflightPayload = {
      lines: [{ variantId, qty: 1 }],
      deliveryZone: "inside_dhaka" as const,
      couponCode: null,
      idempotencyKey: inflightKey,
      customerName: "Inflight Buyer",
      customerPhone: "01711000222",
      deliveryAddress: "Dhanmondi",
      customerNote: "",
    };
    const inflightPlaced = await placeGuestByogOrder(kalamId, inflightPayload, {
      db: appDb,
      receiptTokenSecret:
        process.env.RECEIPT_TOKEN_SECRET ??
        "int-receipt-secret-key-at-least-32-chars",
      paymentEncryptionKey: paymentKey,
    });
    expect(inflightPlaced.order.gatewayUrl).toBeNull();

    const replay503 = await sendHttpRequest({
      port: webPort,
      path: "/api/storefront/checkout/byog",
      method: "POST",
      headers: {
        Host: `${kalamSlug}.localhost:${String(webPort)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(inflightPayload),
    });
    expect(replay503.status).toBe(503);
    expect(replay503.headers["retry-after"]).toBe("2");

    // Expire inflight order so worker Reaper cleans it up and verify Late IPN flagging
    await migratorDb
      .update(orders)
      .set({ reservationExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(orders.id, inflightPlaced.order.id));

    const reapDeadline = Date.now() + 10_000;
    let reapedStatus: string | undefined;
    while (Date.now() < reapDeadline) {
      const [row] = await migratorDb
        .select({ orderStatus: orders.orderStatus })
        .from(orders)
        .where(eq(orders.id, inflightPlaced.order.id));
      if (row?.orderStatus === "cancelled") {
        reapedStatus = row.orderStatus;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    expect(reapedStatus).toBe("cancelled");

    const expectedTotalBdt = (inflightPlaced.order.totalPaisa / 100).toFixed(2);
    const lateValId = `VAL-REAP-LATE-${suffix}`;
    await sendHttpRequest({
      port: sslStubPort,
      path: "/_stub/register-tx",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        valId: lateValId,
        tranId: inflightPlaced.order.orderNumber,
        totalAmount: expectedTotalBdt,
        storeId,
        storePasswd,
      }),
    });
    const lateSignedIpn = signSslCommerzFields(
      {
        tran_id: inflightPlaced.order.orderNumber,
        val_id: lateValId,
        amount: expectedTotalBdt,
        currency: "BDT",
        status: "VALID",
      },
      storePasswd,
    );
    const lateIpnRes = await sendHttpRequest({
      port: webPort,
      path: `/api/webhooks/payment/sslcommerz/${kalamId}`,
      method: "POST",
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(lateSignedIpn).toString(),
    });
    expect(lateIpnRes.status).toBe(200);

    const [lateRow] = await migratorDb
      .select({
        orderStatus: orders.orderStatus,
        paymentStatus: orders.paymentStatus,
        latePaymentFlaggedAt: orders.latePaymentFlaggedAt,
      })
      .from(orders)
      .where(eq(orders.id, inflightPlaced.order.id));
    expect(lateRow?.orderStatus).toBe("cancelled");
    expect(lateRow?.paymentStatus).toBe("paid");
    expect(lateRow?.latePaymentFlaggedAt).not.toBeNull();

    // 2. Normal BYOG checkout via HTTP
    const checkoutRes = await sendHttpRequest({
      port: webPort,
      path: "/api/storefront/checkout/byog",
      method: "POST",
      headers: {
        Host: `${kalamSlug}.localhost:${String(webPort)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        lines: [{ variantId, qty: 1 }],
        deliveryZone: "inside_dhaka",
        couponCode: null,
        idempotencyKey,
        customerName: "Int Buyer",
        customerPhone: "01711555666",
        deliveryAddress: "Banani, Dhaka",
        customerNote: "",
      }),
    });
    expect(checkoutRes.status).toBe(201);
    const checkoutJson = JSON.parse(checkoutRes.body) as {
      orderNumber: string;
      redirectUrl: string;
    };
    expect(checkoutJson.orderNumber).toMatch(/^HG-/);
    expect(checkoutJson.redirectUrl).toContain("/hosted-pay/");

    // Verify hg_pending_receipt cookie has HttpOnly, SameSite=Lax, and NO Secure over HTTP
    const setCookieHeader = checkoutRes.headers["set-cookie"]?.[0] ?? "";
    expect(setCookieHeader).toContain(`hg_pending_receipt_${checkoutJson.orderNumber}=`);
    expect(setCookieHeader.toLowerCase()).toContain("httponly");
    expect(setCookieHeader.toLowerCase()).toContain("samesite=lax");
    expect(setCookieHeader.toLowerCase()).not.toContain("; secure");

    const cookiePair = setCookieHeader.split(";")[0] ?? "";

    // 3. IPN pre-DB & auth guards
    const badSurfaceIpn = await sendHttpRequest({
      port: webPort,
      path: `/api/webhooks/payment/sslcommerz/${kalamId}`,
      method: "POST",
      headers: {
        Host: `${kalamSlug}.localhost:${String(webPort)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "tran_id=x&verify_sign=y",
    });
    expect(badSurfaceIpn.status).toBe(404);

    const badProviderIpn = await sendHttpRequest({
      port: webPort,
      path: `/api/webhooks/payment/unknown/${kalamId}`,
      method: "POST",
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "tran_id=x&verify_sign=y",
    });
    expect(badProviderIpn.status).toBe(404);

    const badUuidIpn = await sendHttpRequest({
      port: webPort,
      path: "/api/webhooks/payment/sslcommerz/not-a-uuid",
      method: "POST",
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "tran_id=x&verify_sign=y",
    });
    expect(badUuidIpn.status).toBe(401);

    const oversizedIpn = await sendHttpRequest({
      port: webPort,
      path: `/api/webhooks/payment/sslcommerz/${kalamId}`,
      method: "POST",
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: `tran_id=x&verify_sign=y&pad=${"a".repeat(70_000)}`,
    });
    expect(oversizedIpn.status).toBe(413);

    const badSigIpn = await sendHttpRequest({
      port: webPort,
      path: `/api/webhooks/payment/sslcommerz/${kalamId}`,
      method: "POST",
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        tran_id: checkoutJson.orderNumber,
        val_id: "VAL-BAD-SIG",
        verify_key: "tran_id",
        verify_sign: "00000000000000000000000000000000",
      }).toString(),
    });
    expect(badSigIpn.status).toBe(401);

    // 4. Register tx & flip stub validateMode=5xx -> IPN returns 503 and queues outbox reconciliation
    const valId = `VAL-INT-${suffix}`;
    await sendHttpRequest({
      port: sslStubPort,
      path: "/_stub/register-tx",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        valId,
        tranId: checkoutJson.orderNumber,
        totalAmount: expectedTotalBdt,
        storeId,
        storePasswd,
      }),
    });
    await sendHttpRequest({
      port: sslStubPort,
      path: "/_stub/behavior",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ validateMode: "5xx" }),
    });

    const signedIpn = signSslCommerzFields(
      {
        tran_id: checkoutJson.orderNumber,
        val_id: valId,
        amount: expectedTotalBdt,
        currency: "BDT",
        status: "VALID",
      },
      storePasswd,
    );

    const ipn503 = await sendHttpRequest({
      port: webPort,
      path: `/api/webhooks/payment/sslcommerz/${kalamId}`,
      method: "POST",
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(signedIpn).toString(),
    });
    expect(ipn503.status).toBe(503);

    // Recover stub -> worker reconciles outbox event to paid + confirmed
    await sendHttpRequest({
      port: sslStubPort,
      path: "/_stub/behavior",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ validateMode: "normal" }),
    });

    const reconcileDeadline = Date.now() + 15_000;
    let settledOrder: { paymentStatus: string; orderStatus: string } | undefined;
    while (Date.now() < reconcileDeadline) {
      const [row] = await migratorDb
        .select({
          paymentStatus: orders.paymentStatus,
          orderStatus: orders.orderStatus,
        })
        .from(orders)
        .where(eq(orders.orderNumber, checkoutJson.orderNumber));
      if (row?.paymentStatus === "paid" && row.orderStatus === "confirmed") {
        settledOrder = row;
        break;
      }
      await new Promise((r) => setTimeout(r, 300));
    }
    expect(settledOrder).toEqual({
      paymentStatus: "paid",
      orderStatus: "confirmed",
    });

    // Receipt authenticated by hg_pending_receipt cookie returns 200; cookie-less returns 404
    const receiptWithCookie = await sendHttpRequest({
      port: webPort,
      path: `/orders/${checkoutJson.orderNumber}?payment=success`,
      headers: {
        Host: `${kalamSlug}.localhost:${String(webPort)}`,
        Cookie: cookiePair,
      },
    });
    expect(receiptWithCookie.status).toBe(200);
    expect(receiptWithCookie.body).toContain("Paid (SSLCommerz)");

    const receiptNoCookie = await sendHttpRequest({
      port: webPort,
      path: `/orders/${checkoutJson.orderNumber}`,
      headers: {
        Host: `${kalamSlug}.localhost:${String(webPort)}`,
      },
    });
    expect(receiptNoCookie.status).toBe(404);
  });

  it("verifies custom domain via UDP DNS stub and enforces /api/internal/tls/ask", async () => {
    const customDomain = `shop-${suffix}.kalambrand.example`;
    const domain = await withTenant(
      kalamId,
      (tx) =>
        createPendingDomain(tx, kalamId, customDomain, {
          rootDomain: `localhost:${String(webPort)}`,
        }),
      { db: appDb },
    );

    await sendHttpRequest({
      port: dnsHttpPort,
      path: "/_test/records",
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        txt: {
          [`_haatghor-verify.${customDomain}`]: [
            `haatghor-verify=${domain.verificationToken ?? ""}`,
          ],
        },
        cname: {
          [customDomain]: "shops.localhost",
        },
      }),
    });

    process.env.CUSTOM_DOMAIN_DNS_SERVERS = `127.0.0.1:${String(dnsUdpPort)}`;
    const verified = await verifyTenantDomain(kalamId, domain.id, {
      db: appDb,
      rootDomain: `localhost:${String(webPort)}`,
      cnameTarget: "shops.localhost",
    });
    expect(verified.verifiedAt).not.toBeNull();

    // /api/internal/tls/ask checks
    const unauthTls = await sendHttpRequest({
      port: webPort,
      path: `/api/internal/tls/ask?domain=${customDomain}`,
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        Authorization: "Bearer wrong-secret",
      },
    });
    expect(unauthTls.status).toBe(401);

    const portTls = await sendHttpRequest({
      port: webPort,
      path: `/api/internal/tls/ask?domain=${customDomain}:3000`,
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        Authorization: `Bearer ${tlsSecret}`,
      },
    });
    expect(portTls.status).toBe(400);

    const suspendedTls = await sendHttpRequest({
      port: webPort,
      path: `/api/internal/tls/ask?domain=${suspendedSlug}.localhost`,
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        Authorization: `Bearer ${tlsSecret}`,
      },
    });
    expect(suspendedTls.status).toBe(403);

    const activeCustomTls = await sendHttpRequest({
      port: webPort,
      path: `/api/internal/tls/ask?domain=${customDomain}`,
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        Authorization: `Bearer ${tlsSecret}`,
      },
    });
    expect(activeCustomTls.status).toBe(200);

    const activeSubdomainTls = await sendHttpRequest({
      port: webPort,
      path: `/api/internal/tls/ask?domain=${kalamSlug}.localhost`,
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        Authorization: `Bearer ${tlsSecret}`,
      },
    });
    expect(activeSubdomainTls.status).toBe(200);
  });

  it("drains worker cleanly on SIGTERM", async () => {
    const exitCode = await stopChild(workerChild);
    workerChild = null;
    expect(exitCode).toBe(0);
  });
});
