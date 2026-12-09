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
  deliveryRules,
  tenantGatewayConfigs,
  tenantPaymentConfigs,
  tenantProfiles,
  tenants,
} from "@haatghor/db/schema";
import {
  createInitialTenantProfile,
  provisionTenantStore,
  seedDefaultDeliveryRules,
  upsertTenantGatewayConfig,
  upsertTenantPaymentConfig,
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
  stop: () => Promise<void>;
}> {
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
  throw new Error(`next start timed out waiting for /api/health:\n${logs}`);
}

describe("DEC-ARCH-07 Payment Cache Isolation & Profile PII Exclusion", () => {
  const runSuffix = randomUUID().replace(/-/g, "").slice(0, 8);
  const kalamSlug = `kalam-pay-${runSuffix}`;
  const rodelaSlug = `rodela-pay-${runSuffix}`;
  const revalidateSecret =
    process.env.INTERNAL_REVALIDATE_SECRET ??
    "test-internal-revalidate-secret-at-least-32-chars";
  const paymentEncryptionKey =
    process.env.PAYMENT_ENCRYPTION_KEY ??
    "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

  let appPool: Pool;
  let migratorPool: Pool;
  let appDb: DbClient;
  let migratorDb: DbClient;
  let redis: Redis;
  let port = 0;
  let server: { stop: () => Promise<void> } | null = null;

  let kalamId = "";
  let rodelaId = "";

  beforeAll(async () => {
    const repoRoot = resolve(import.meta.dirname, "../..");
    const webDir = resolve(repoRoot, "apps/web");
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

    appPool = createDbPool(appUrl, { max: 5 });
    migratorPool = createDbPool(migratorUrl, { max: 3 });
    appDb = createDbClient(appPool);
    migratorDb = createDbClient(migratorPool);
    redis = new Redis(valkeyUrl, {
      commandTimeout: 250,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
    });

    kalamId = await provisionTenantStore(kalamSlug, migratorDb);
    rodelaId = await provisionTenantStore(rodelaSlug, migratorDb);

    await withTenant(
      kalamId,
      async (tx) => {
        await createInitialTenantProfile(tx, kalamId, {
          displayName: `Kalam Pay Shop ${runSuffix}`,
          tagline: "Handloom Crafts",
          themePreset: "warm-craft",
          accentHex: "#9A3412",
          defaultLocale: "en",
          supportPhone: "01799887766",
          storeAddress: "Private Dispatch Warehouse 404, Dhaka",
        });
        await seedDefaultDeliveryRules(tx, kalamId);
        await upsertTenantPaymentConfig(tx, kalamId, {
          provider: "bkash",
          accountNumber: "01711000801",
          accountType: "personal",
          instructionsEn: `Kalam Bkash Ref ${runSuffix}`,
          instructionsBn: `কালাম বিকাশ ${runSuffix}`,
          isActive: true,
        });
        await upsertTenantGatewayConfig(
          tx,
          kalamId,
          {
            provider: "sslcommerz",
            storeId: `kalam_store_secret_${runSuffix}`,
            storePasswd: `kalam_passwd_secret_${runSuffix}`,
            isSandbox: true,
            isActive: true,
          },
          { encryptionKey: paymentEncryptionKey },
        );
      },
      { db: appDb },
    );

    await withTenant(
      rodelaId,
      async (tx) => {
        await createInitialTenantProfile(tx, rodelaId, {
          displayName: `Rodela Pay Shop ${runSuffix}`,
          tagline: "Botanicals",
          themePreset: "beauty-soft",
          accentHex: "#7C3AED",
          defaultLocale: "bn",
        });
        await seedDefaultDeliveryRules(tx, rodelaId);
        await upsertTenantPaymentConfig(tx, rodelaId, {
          provider: "nagad",
          accountNumber: "01811000902",
          accountType: "merchant",
          instructionsEn: `Rodela Nagad Ref ${runSuffix}`,
          instructionsBn: `রোদেলা নগদ ${runSuffix}`,
          isActive: true,
        });
      },
      { db: appDb },
    );

    await redis.del(
      `routing:host:${kalamSlug}.localhost`,
      `routing:host:${rodelaSlug}.localhost`,
    );

    await runNextBuild(webDir);
    port = await getFreePort();
    server = await startNextServer({
      webDir,
      port,
      env: {
        DATABASE_URL: appUrl,
        VALKEY_URL: valkeyUrl,
        ROOT_DOMAIN: `localhost:${String(port)}`,
        TRUST_PROXY_HEADERS: "false",
        INTERNAL_REVALIDATE_SECRET: revalidateSecret,
        RECEIPT_TOKEN_SECRET:
          process.env.RECEIPT_TOKEN_SECRET ??
          "test-receipt-secret-key-at-least-32-chars",
        COURIER_ENCRYPTION_KEY:
          process.env.COURIER_ENCRYPTION_KEY ??
          "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        PAYMENT_ENCRYPTION_KEY: paymentEncryptionKey,
        STEADFAST_API_BASE_URL:
          process.env.STEADFAST_API_BASE_URL ?? "http://127.0.0.1:4010/api/v1",
      },
    });
  }, 180_000);

  afterAll(async () => {
    try {
      if (server) {
        await server.stop();
      }
      await redis.del(
        `routing:host:${kalamSlug}.localhost`,
        `routing:host:${rodelaSlug}.localhost`,
      );
      await redis.quit();
    } finally {
      for (const tid of [kalamId, rodelaId]) {
        if (!tid) continue;
        await migratorDb
          .delete(tenantGatewayConfigs)
          .where(eq(tenantGatewayConfigs.tenantId, tid));
        await migratorDb
          .delete(tenantPaymentConfigs)
          .where(eq(tenantPaymentConfigs.tenantId, tid));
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

  it("isolates cold-start payment caches across concurrent tenants and excludes supportPhone/storeAddress from storefront profile", async () => {
    const [kalamHome, kalamCheckout, rodelaCheckout] = await Promise.all([
      sendHttpRequest({
        port,
        path: "/",
        headers: { Host: `${kalamSlug}.localhost:${String(port)}` },
      }),
      sendHttpRequest({
        port,
        path: "/checkout",
        headers: { Host: `${kalamSlug}.localhost:${String(port)}` },
      }),
      sendHttpRequest({
        port,
        path: "/checkout",
        headers: { Host: `${rodelaSlug}.localhost:${String(port)}` },
      }),
    ]);

    expect(kalamHome.status).toBe(200);
    expect(kalamHome.body).toContain(`Kalam Pay Shop ${runSuffix}`);
    expect(kalamHome.body).not.toContain("01799887766");
    expect(kalamHome.body).not.toContain("Private Dispatch Warehouse 404");

    expect(kalamCheckout.status).toBe(200);
    expect(kalamCheckout.body).toContain("01711000801");
    expect(kalamCheckout.body).toContain('\\"sslcommerzEnabled\\":true');
    expect(kalamCheckout.body).not.toContain(`kalam_store_secret_${runSuffix}`);
    expect(kalamCheckout.body).not.toContain(`kalam_passwd_secret_${runSuffix}`);
    expect(kalamCheckout.body).not.toContain("01811000902");
    expect(kalamCheckout.body).not.toContain(`Rodela Nagad Ref ${runSuffix}`);

    expect(rodelaCheckout.status).toBe(200);
    expect(rodelaCheckout.body).toContain("01811000902");
    expect(rodelaCheckout.body).toContain('\\"sslcommerzEnabled\\":false');
    expect(rodelaCheckout.body).not.toContain('\\"sslcommerzEnabled\\":true');
    expect(rodelaCheckout.body).not.toContain("01711000801");
    expect(rodelaCheckout.body).not.toContain(`Kalam Bkash Ref ${runSuffix}`);
  });

  it("revalidates only targeted tenant payment tag via POST /api/internal/revalidate with scope=payment", async () => {
    await migratorPool.query(
      `UPDATE public.tenant_payment_configs
       SET account_number = '01711000888', updated_at = now()
       WHERE tenant_id = $1 AND provider = 'bkash'`,
      [kalamId],
    );
    await migratorPool.query(
      `UPDATE public.tenant_gateway_configs
       SET is_active = false, updated_at = now()
       WHERE tenant_id = $1 AND provider = 'sslcommerz'`,
      [kalamId],
    );

    const beforeRevalidate = await sendHttpRequest({
      port,
      path: "/checkout",
      headers: { Host: `${kalamSlug}.localhost:${String(port)}` },
    });
    expect(beforeRevalidate.status).toBe(200);
    expect(beforeRevalidate.body).toContain("01711000801");
    expect(beforeRevalidate.body).toContain('\\"sslcommerzEnabled\\":true');

    const revalidateRes = await sendHttpRequest({
      port,
      path: "/api/internal/revalidate",
      method: "POST",
      headers: {
        Host: `api.localhost:${String(port)}`,
        Authorization: `Bearer ${revalidateSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ tenantId: kalamId, scope: "payment" }),
    });
    expect(revalidateRes.status).toBe(200);
    expect(revalidateRes.headers["cache-control"]).toBe("no-store");

    const afterRevalidate = await sendHttpRequest({
      port,
      path: "/checkout",
      headers: { Host: `${kalamSlug}.localhost:${String(port)}` },
    });
    expect(afterRevalidate.status).toBe(200);
    expect(afterRevalidate.body).toContain("01711000888");
    expect(afterRevalidate.body).toContain('\\"sslcommerzEnabled\\":false');
    expect(afterRevalidate.body).not.toContain('\\"sslcommerzEnabled\\":true');
    expect(afterRevalidate.body).not.toContain("01811000902");
  });
});
