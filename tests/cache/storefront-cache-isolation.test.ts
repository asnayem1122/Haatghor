import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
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
  coupons,
  deliveryRules,
  orderItems,
  orders,
  outboxEvents,
  products,
  productVariants,
  tenantProfiles,
  tenants,
} from "@haatghor/db/schema";
import {
  createCategory,
  createCoupon,
  createProduct,
  createVariant,
  seedDefaultDeliveryRules,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";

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
      `${roleLabel} must target the haatghor_test database, received "${parsed.pathname}".`,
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
          reject(new Error("Failed to allocate an ephemeral TCP port."));
        });
        return;
      }
      const { port } = address;
      server.close((closeErr) => {
        if (closeErr) {
          reject(closeErr);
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
      env: {
        ...process.env,
        NODE_ENV: "production",
      },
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
      rejectBuild(
        new Error(
          `next build failed with exit code ${String(code)}:\n${stderr}`,
        ),
      );
    });
  });
}

async function startNextServer(options: {
  webDir: string;
  port: number;
  env: Record<string, string>;
}): Promise<{
  process: ChildProcess;
  getLogs: () => string;
  stop: () => Promise<void>;
}> {
  const nextBin = resolve(options.webDir, "node_modules/next/dist/bin/next");
  const child = spawn(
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
  child.stdout.on("data", (chunk: Buffer) => {
    logs += chunk.toString("utf8");
  });
  child.stderr.on("data", (chunk: Buffer) => {
    logs += chunk.toString("utf8");
  });

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `next start exited early (${String(child.exitCode)}):\n${logs}`,
      );
    }
    try {
      const res = await sendHttpRequest({
        port: options.port,
        path: "/api/health",
        headers: { Host: `localhost:${String(options.port)}` },
      });
      if (res.status === 200) {
        return {
          process: child,
          getLogs: () => logs,
          stop: async () => {
            if (child.exitCode !== null) {
              return;
            }
            child.kill("SIGTERM");
            await new Promise<void>((resolveStop) => {
              const timer = setTimeout(() => {
                if (child.exitCode === null) {
                  child.kill("SIGKILL");
                }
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
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  child.kill("SIGKILL");
  throw new Error(`Timed out waiting for next start healthcheck:\n${logs}`);
}

describe("Gate 3B Cold-Start Storefront 'use cache' Isolation & Live Stock Island", () => {
  const repoRoot = resolve(import.meta.dirname, "../..");
  const webDir = resolve(repoRoot, "apps/web");
  const runSuffix = randomUUID().slice(0, 8);
  const kalamSlug = `kalam-aura-${runSuffix}`;
  const rodelaSlug = `rodela-aura-${runSuffix}`;
  const revalidateSecret = `test-revalidate-secret-${runSuffix}-0123456789`;
  const receiptSecret = `test-receipt-secret-${runSuffix}-0123456789abcdef`;

  let appPool!: Pool;
  let migratorPool!: Pool;
  let initializedPools = false;
  let appDb!: DbClient;
  let migratorDb!: DbClient;
  let valkeyClient!: Redis;
  let initializedValkey = false;

  let kalamId = "";
  let rodelaId = "";
  let kalamVariantId = "";
  let kalamProductSlug = "";

  let port = 0;
  let server:
    | { getLogs: () => string; stop: () => Promise<void> }
    | undefined;

  beforeAll(async () => {
    loadEnvFallback(resolve(repoRoot, ".env.local"));
    loadEnvFallback(resolve(repoRoot, ".env"));

    const rawAppUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
    const rawMigratorUrl =
      process.env.TEST_DATABASE_MIGRATOR_URL ??
      process.env.DATABASE_MIGRATOR_URL;
    const valkeyUrl = process.env.VALKEY_URL ?? "redis://localhost:6379";

    if (!rawAppUrl || !rawMigratorUrl) {
      throw new Error(
        "DATABASE_URL and DATABASE_MIGRATOR_URL are required for storefront cache tests.",
      );
    }

    const appTestUrl = toTestDatabaseUrl(rawAppUrl, "DATABASE_URL");
    const migratorTestUrl = toTestDatabaseUrl(
      rawMigratorUrl,
      "DATABASE_MIGRATOR_URL",
    );

    appPool = createDbPool(appTestUrl, { max: 4 });
    migratorPool = createDbPool(migratorTestUrl, { max: 2 });
    initializedPools = true;
    appDb = createDbClient(appPool);
    migratorDb = createDbClient(migratorPool);

    valkeyClient = new Redis(valkeyUrl, {
      commandTimeout: 500,
      maxRetriesPerRequest: 1,
    });
    initializedValkey = true;

    const [insertedKalam] = await migratorDb
      .insert(tenants)
      .values({ slug: kalamSlug, status: "active" })
      .returning({ id: tenants.id });
    const [insertedRodela] = await migratorDb
      .insert(tenants)
      .values({ slug: rodelaSlug, status: "active" })
      .returning({ id: tenants.id });

    if (!insertedKalam || !insertedRodela) {
      throw new Error("Failed to seed storefront cache test tenants.");
    }

    kalamId = insertedKalam.id;
    rodelaId = insertedRodela.id;

    await migratorDb.insert(tenantProfiles).values([
      {
        tenantId: kalamId,
        displayName: `Kalam Craft ${runSuffix}`,
        tagline: "Warm Handloom Wear",
        themePreset: "warm-craft",
        accentHex: "#9A3412",
        defaultLocale: "en",
      },
      {
        tenantId: rodelaId,
        displayName: `Rodela Botanicals ${runSuffix}`,
        tagline: "কোমল স্কিনকেয়ার",
        themePreset: "beauty-soft",
        accentHex: "#BE185D",
        defaultLocale: "bn",
      },
    ]);

    kalamProductSlug = `handloom-panjabi-${runSuffix}`;

    await withTenant(
      kalamId,
      async (tx) => {
        await seedDefaultDeliveryRules(tx, kalamId);
        const cat = await createCategory(tx, kalamId, {
          slug: "panjabi",
          nameEn: "Panjabi",
          nameBn: "পাঞ্জাবি",
        });
        const prod = await createProduct(tx, kalamId, {
          categoryId: cat.id,
          slug: kalamProductSlug,
          titleEn: `Kalam Panjabi ${runSuffix}`,
          titleBn: `কালাম পাঞ্জাবি ${runSuffix}`,
          status: "active",
        });
        const variant = await createVariant(tx, kalamId, prod.id, {
          sku: `KLM-${runSuffix}`,
          title: "Ivory / L",
          optionsJson: { color_hex: "#FAF7F2" },
          pricePaisa: 185_000,
          stockQty: 4,
        });
        kalamVariantId = variant.id;
        await createCoupon(tx, kalamId, {
          code: "KALAM10",
          discountType: "fixed_paisa",
          discountValue: 10_000,
          minOrderPaisa: 50_000,
          isActive: true,
        });
      },
      { db: appDb },
    );

    await withTenant(
      rodelaId,
      async (tx) => {
        await seedDefaultDeliveryRules(tx, rodelaId);
        const cat = await createCategory(tx, rodelaId, {
          slug: "serums",
          nameEn: "Serums",
          nameBn: "সিরাম",
        });
        const prod = await createProduct(tx, rodelaId, {
          categoryId: cat.id,
          slug: `glow-serum-${runSuffix}`,
          titleEn: `Rodela Serum ${runSuffix}`,
          titleBn: `রোদেলা সিরাম ${runSuffix}`,
          status: "active",
        });
        await createVariant(tx, rodelaId, prod.id, {
          sku: `RDL-${runSuffix}`,
          title: "30ml",
          optionsJson: { color_hex: "#FBCFE8" },
          pricePaisa: 65_000,
          stockQty: 12,
        });
      },
      { db: appDb },
    );

    if (!existsSync(resolve(webDir, ".next/BUILD_ID"))) {
      await runNextBuild(webDir);
    }

    port = await getFreePort();
    server = await startNextServer({
      webDir,
      port,
      env: {
        DATABASE_URL: appTestUrl,
        VALKEY_URL: valkeyUrl,
        ROOT_DOMAIN: `localhost:${String(port)}`,
        TRUST_PROXY_HEADERS: "false",
        INTERNAL_REVALIDATE_SECRET: revalidateSecret,
        RECEIPT_TOKEN_SECRET: receiptSecret,
      },
    });
  }, 180_000);

  afterAll(async () => {
    if (server) {
      const serverLogs = server.getLogs();
      await server.stop();
      if (process.exitCode && serverLogs) {
        console.error("next start logs:\n" + serverLogs);
      }
    }
    if (initializedValkey) {
      await valkeyClient.del(
        `routing:host:${kalamSlug}.localhost`,
        `routing:host:${rodelaSlug}.localhost`,
      );
      await valkeyClient.quit();
    }
    if (initializedPools) {
      for (const tid of [kalamId, rodelaId]) {
        if (!tid) continue;
        await migratorDb
          .delete(outboxEvents)
          .where(eq(outboxEvents.tenantId, tid));
        await migratorDb.delete(orderItems).where(eq(orderItems.tenantId, tid));
        await migratorDb.delete(orders).where(eq(orders.tenantId, tid));
        await migratorDb.delete(coupons).where(eq(coupons.tenantId, tid));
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
      await appPool.end();
      await migratorPool.end();
    }
  });

  it("isolates cold-start profile, catalog, and delivery caches between concurrent tenants", async () => {
    const [kalamHome, rodelaHome] = await Promise.all([
      sendHttpRequest({
        port,
        path: "/",
        headers: { Host: `${kalamSlug}.localhost:${String(port)}` },
      }),
      sendHttpRequest({
        port,
        path: "/",
        headers: { Host: `${rodelaSlug}.localhost:${String(port)}` },
      }),
    ]);

    expect(kalamHome.status).toBe(200);
    expect(kalamHome.headers["cache-control"]).toBe("private, no-cache");
    expect(kalamHome.body).toContain(`Kalam Craft ${runSuffix}`);
    expect(kalamHome.body).toContain(`Kalam Panjabi ${runSuffix}`);
    expect(kalamHome.body).not.toContain(`Rodela Botanicals ${runSuffix}`);
    expect(kalamHome.body).not.toContain(`Rodela Serum ${runSuffix}`);

    expect(rodelaHome.status).toBe(200);
    expect(rodelaHome.body).toContain(`Rodela Botanicals ${runSuffix}`);
    expect(rodelaHome.body).toContain(`রোদেলা সিরাম ${runSuffix}`);
    expect(rodelaHome.body).not.toContain(`Kalam Craft ${runSuffix}`);
  });

  it("sets HostOnly hg_locale cookie and isolates bilingual rendering per tenant", async () => {
    const localeRes = await sendHttpRequest({
      port,
      path: "/api/storefront/locale",
      method: "POST",
      headers: {
        Host: `${kalamSlug}.localhost:${String(port)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ locale: "bn" }),
    });

    expect(localeRes.status).toBe(200);
    expect(localeRes.headers["cache-control"]).toBe("no-store");
    const setCookieHeader = localeRes.headers["set-cookie"];
    const cookieStr = Array.isArray(setCookieHeader)
      ? setCookieHeader.join("; ")
      : "";
    expect(cookieStr).toContain("hg_locale=bn");
    expect(cookieStr.toLowerCase()).not.toContain("domain=");

    const kalamBn = await sendHttpRequest({
      port,
      path: "/",
      headers: {
        Host: `${kalamSlug}.localhost:${String(port)}`,
        Cookie: "hg_locale=bn",
      },
    });
    expect(kalamBn.status).toBe(200);
    expect(kalamBn.body).toContain(`কালাম পাঞ্জাবি ${runSuffix}`);
    expect(kalamBn.body).toContain("৳১,৮৫০");
  });

  it("reflects live PDP stock_qty updates immediately without revalidateTag", async () => {
    const firstPdp = await sendHttpRequest({
      port,
      path: `/products/${kalamProductSlug}`,
      headers: { Host: `${kalamSlug}.localhost:${String(port)}` },
    });
    expect(firstPdp.status).toBe(200);
    expect(firstPdp.body).toContain("Only 4 left");

    // Mutate stock directly in DB without calling revalidateTag
    await migratorPool.query(
      "UPDATE public.product_variants SET stock_qty = 1 WHERE tenant_id = $1 AND id = $2",
      [kalamId, kalamVariantId],
    );

    const updatedPdp = await sendHttpRequest({
      port,
      path: `/products/${kalamProductSlug}`,
      headers: { Host: `${kalamSlug}.localhost:${String(port)}` },
    });
    expect(updatedPdp.status).toBe(200);
    expect(updatedPdp.body).toContain("Only 1 left");
    expect(updatedPdp.body).toContain(`Kalam Panjabi ${runSuffix}`);
  });

  it("enforces no-store, no-referrer, and receipt token verification on /orders/*", async () => {
    const checkoutRes = await sendHttpRequest({
      port,
      path: "/api/storefront/checkout/cod",
      method: "POST",
      headers: {
        Host: `${kalamSlug}.localhost:${String(port)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        lines: [{ variantId: kalamVariantId, qty: 1 }],
        deliveryZone: "inside_dhaka",
        couponCode: "KALAM10",
        idempotencyKey: randomUUID(),
        customerName: "Cache Test Buyer",
        customerPhone: "01711000111",
        deliveryAddress: "Banani, Dhaka",
        customerNote: "",
      }),
    });

    expect(checkoutRes.status).toBe(201);
    const checkoutData = JSON.parse(checkoutRes.body) as {
      order: { orderNumber: string };
      receiptToken: string;
    };

    const missingToken = await sendHttpRequest({
      port,
      path: `/orders/${checkoutData.order.orderNumber}`,
      headers: { Host: `${kalamSlug}.localhost:${String(port)}` },
    });
    expect(missingToken.status).toBe(404);
    expect(missingToken.headers["cache-control"]).toBe("no-store, private");
    expect(missingToken.headers["referrer-policy"]).toBe("no-referrer");

    const crossTenantReceipt = await sendHttpRequest({
      port,
      path: `/orders/${checkoutData.order.orderNumber}?token=${encodeURIComponent(checkoutData.receiptToken)}`,
      headers: { Host: `${rodelaSlug}.localhost:${String(port)}` },
    });
    expect(crossTenantReceipt.status).toBe(404);

    const validReceipt = await sendHttpRequest({
      port,
      path: `/orders/${checkoutData.order.orderNumber}?token=${encodeURIComponent(checkoutData.receiptToken)}`,
      headers: { Host: `${kalamSlug}.localhost:${String(port)}` },
    });
    expect(validReceipt.status).toBe(200);
    expect(validReceipt.headers["cache-control"]).toBe("no-store, private");
    expect(validReceipt.headers["referrer-policy"]).toBe("no-referrer");
    expect(validReceipt.body).toContain(checkoutData.order.orderNumber);
    expect(validReceipt.body).toContain("noindex");
  });
});
