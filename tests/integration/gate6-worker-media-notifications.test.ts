import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import Redis from "ioredis";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

interface SharpInstanceLike {
  withMetadata(opts: { exif: Record<string, Record<string, string>> }): SharpInstanceLike;
  jpeg(opts: { quality: number }): SharpInstanceLike;
  toBuffer(): Promise<Buffer>;
  metadata(): Promise<{ format?: string; width?: number; exif?: unknown }>;
}

type SharpFactoryLike = (
  input:
    | Uint8Array
    | {
        create: {
          width: number;
          height: number;
          channels: number;
          background: { r: number; g: number; b: number };
        };
      },
) => SharpInstanceLike;

const workerPkgRequire = createRequire(
  resolve(import.meta.dirname, "../../apps/worker/package.json"),
);
const sharp = workerPkgRequire("sharp") as SharpFactoryLike;
import {
  createDbClient,
  createDbPool,
  type DbClient,
} from "@haatghor/db/client";
import {
  categories,
  deliveryRules,
  domains,
  invitation,
  member,
  orderEvents,
  orderItems,
  orders,
  organization,
  outboxEvents,
  productMedia,
  products,
  productVariants,
  tenantProfiles,
  tenants,
  user,
} from "@haatghor/db/schema";
import {
  createCategory,
  createInitialTenantProfile,
  createPendingDomain,
  createProduct,
  createProductMedia,
  createVariant,
  enqueueOutboxEvent,
  placeGuestCodOrder,
  provisionTenantStore,
  seedDefaultDeliveryRules,
  verifyTenantDomain,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import {
  buildHostCacheKey,
  buildMediaOptimizeDedupeKey,
  buildStaffInviteNotificationDedupeKey,
} from "@haatghor/shared";
import {
  buildTenantStorageKey,
  createS3StorageAdapterFromEnv,
  type S3StorageAdapter,
} from "@haatghor/storage";

interface CapturedMessage {
  channel: "sms" | "email";
  headers: http.IncomingHttpHeaders;
  body: Record<string, unknown>;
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
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close(() => {
          reject(new Error("Failed to bind ephemeral TCP port."));
        });
        return;
      }
      const { port } = addr;
      server.close((err) => {
        if (err) reject(err);
        else resolvePort(port);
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
}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolveRes, rejectRes) => {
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
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolveRes({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", rejectRes);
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
): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `Child process exited prematurely with code ${String(child.exitCode)}.`,
      );
    }
    try {
      const res = await sendHttpRequest({ port, path });
      if (res.status === 200) {
        return;
      }
    } catch {
      // Wait for port binding
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for http://127.0.0.1:${String(port)}${path}`);
}

async function waitUntil<T>(
  check: () => Promise<T | null | undefined | false>,
  timeoutMs = 20_000,
  onTimeoutDiagnostics?: () => Promise<string>,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) {
      return value;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  const diag = onTimeoutDiagnostics ? `\n${await onTimeoutDiagnostics()}` : "";
  throw new Error(
    `Condition not satisfied within ${String(timeoutMs)}ms.${diag}`,
  );
}

async function runCommand(
  cmd: string,
  args: string[],
  cwd: string,
  env?: Record<string, string | undefined>,
): Promise<void> {
  await new Promise<void>((resolveCmd, rejectCmd) => {
    const child = spawn(cmd, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    child.on("close", (code) => {
      if (code === 0) {
        resolveCmd();
        return;
      }
      rejectCmd(new Error(`${cmd} ${args.join(" ")} failed (${String(code)}): ${stderr}`));
    });
  });
}

describe("Gate 6 Integration: Worker Media WebP, Notifications, Retention, Metrics & TLS Ask Cache", () => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 8);
  const kalamSlug = `g6-int-kalam-${suffix}`;
  const suspSlug = `g6-int-susp-${suffix}`;
  const tlsSecret = "gate6-int-tls-ask-secret-0123456789ab";
  const revalidateSecret = "gate6-int-revalidate-secret-01234567";
  const receiptSecret = "gate6-int-receipt-secret-0123456789abcd";

  let appPool: Pool;
  let migratorPool: Pool;
  let appDb: DbClient;
  let migratorDb: DbClient;
  let redis: Redis;
  let storage: S3StorageAdapter;

  let webPort = 0;
  let workerPort = 0;
  let disabledWorkerPort = 0;
  let notifyServerPort = 0;
  let revalidateServerPort = 0;

  let notifyServer: http.Server | null = null;
  let revalidateServer: http.Server | null = null;
  let workerChild: ChildProcess | null = null;
  let disabledWorkerChild: ChildProcess | null = null;
  let webChild: ChildProcess | null = null;

  const capturedMessages: CapturedMessage[] = [];
  const revalidateCalls: Array<{ host: string | undefined; body: Record<string, unknown> }> = [];
  const workerStderrChunks: string[] = [];
  let failNextSms422 = false;
  let failNextRevalidate503 = false;
  let workerAppUrl = "";
  let workerValkeyUrl = "";

  let kalamId = "";
  let suspId = "";
  let productId = "";
  let variantId = "";
  let orgId = "";
  let ownerUserId = "";
  const cleanupS3Keys: string[] = [];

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

    workerAppUrl = appUrl;
    workerValkeyUrl = valkeyUrl;

    appPool = createDbPool(appUrl, { max: 8 });
    migratorPool = createDbPool(migratorUrl, { max: 4 });
    appDb = createDbClient(appPool);
    migratorDb = createDbClient(migratorPool);
    redis = new Redis(valkeyUrl, {
      commandTimeout: 500,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
    });
    storage = createS3StorageAdapterFromEnv();

    kalamId = await provisionTenantStore(kalamSlug, migratorDb);
    suspId = await provisionTenantStore(suspSlug, migratorDb);
    await migratorDb
      .update(tenants)
      .set({ status: "suspended" })
      .where(eq(tenants.id, suspId));

    ownerUserId = `g6-int-owner-${suffix}`;
    orgId = `g6-int-org-${suffix}`;
    await migratorDb.insert(user).values({
      id: ownerUserId,
      name: "Gate 6 Owner",
      email: `g6-owner-${suffix}@test.local`,
      emailVerified: true,
    });
    await migratorDb.insert(organization).values({
      id: orgId,
      name: "Gate 6 Kalam",
      slug: kalamSlug,
      tenantId: kalamId,
    });
    await migratorDb.insert(member).values({
      id: `g6-int-mem-${suffix}`,
      organizationId: orgId,
      userId: ownerUserId,
      role: "owner",
    });

    await withTenant(
      kalamId,
      async (tx) => {
        await createInitialTenantProfile(tx, kalamId, {
          displayName: `Kalam Int6 ${suffix}`,
          tagline: "Gate 6 Integration",
          themePreset: "warm-craft",
          accentHex: "#0F5D45",
          defaultLocale: "en",
        });
        await seedDefaultDeliveryRules(tx, kalamId);
        const cat = await createCategory(tx, kalamId, {
          slug: "g6-int-cat",
          nameEn: "G6 Cat",
        });
        const prod = await createProduct(tx, kalamId, {
          categoryId: cat.id,
          slug: "g6-int-prod",
          titleEn: "G6 Jamdani",
          status: "active",
        });
        productId = prod.id;
        const v1 = await createVariant(tx, kalamId, prod.id, {
          sku: `G6-INT-${suffix}`,
          title: "Standard",
          pricePaisa: 120_000,
          stockQty: 20,
        });
        variantId = v1.id;
      },
      { db: migratorDb },
    );

    webPort = await getFreePort();
    workerPort = await getFreePort();
    disabledWorkerPort = await getFreePort();
    notifyServerPort = await getFreePort();
    revalidateServerPort = await getFreePort();

    notifyServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const parsed = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
        if (req.url === "/api/v3/send-sms") {
          capturedMessages.push({
            channel: "sms",
            headers: req.headers,
            body: parsed,
          });
          if (failNextSms422) {
            failNextSms422 = false;
            res.writeHead(422, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ status: "FAILED", status_code: 422 }));
            return;
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              status: "SUCCESS",
              status_code: 200,
              smsinfo: [{ reference_id: "int-sms-1" }],
            }),
          );
          return;
        }
        if (req.url === "/emails") {
          capturedMessages.push({
            channel: "email",
            headers: req.headers,
            body: parsed,
          });
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ id: "int-email-1" }));
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });
    await new Promise<void>((resolveSrv) => {
      notifyServer?.listen(notifyServerPort, "127.0.0.1", () => {
        resolveSrv();
      });
    });

    revalidateServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        const parsed = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
        if (req.url === "/api/internal/revalidate") {
          revalidateCalls.push({ host: req.headers.host, body: parsed });
          if (failNextRevalidate503) {
            failNextRevalidate503 = false;
            res.writeHead(503, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "transient" }));
            return;
          }
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ revalidated: true }));
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });
    await new Promise<void>((resolveSrv) => {
      revalidateServer?.listen(revalidateServerPort, "127.0.0.1", () => {
        resolveSrv();
      });
    });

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

    webChild = spawn(
      process.execPath,
      [nextBin, "start", "-p", String(webPort)],
      {
        cwd: webDir,
        env: {
          ...process.env,
          NODE_ENV: "production",
          HOSTNAME: "127.0.0.1",
          PORT: String(webPort),
          ROOT_DOMAIN: `localhost:${String(webPort)}`,
          DATABASE_URL: appUrl,
          VALKEY_URL: valkeyUrl,
          INTERNAL_TLS_ASK_SECRET: tlsSecret,
          INTERNAL_REVALIDATE_SECRET: revalidateSecret,
          RECEIPT_TOKEN_SECRET: receiptSecret,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    await waitForHttpReady(webPort, "/api/health", webChild);

    workerChild = spawn(process.execPath, [resolve(workerDir, "dist/index.js")], {
      cwd: workerDir,
      env: {
        ...process.env,
        DATABASE_URL: appUrl,
        VALKEY_URL: valkeyUrl,
        VALKEY_QUEUE_URL: valkeyUrl,
        WORKER_HOST: "127.0.0.1",
        WORKER_PORT: String(workerPort),
        WORKER_OUTBOX_POLL_INTERVAL_MS: "500",
        WORKER_REAPER_INTERVAL_MS: "60000",
        WORKER_RETENTION_INTERVAL_MS: "1500",
        SMS_ENABLED: "true",
        SMS_API_BASE_URL: `http://127.0.0.1:${String(notifyServerPort)}`,
        SMS_API_KEY: "int-sms-key",
        SMS_SENDER_ID: "HAATGHOR",
        EMAIL_ENABLED: "true",
        EMAIL_API_BASE_URL: `http://127.0.0.1:${String(notifyServerPort)}`,
        EMAIL_API_KEY: "int-email-key",
        EMAIL_FROM: "Haatghor <no-reply@haatghor.com.bd>",
        ROOT_DOMAIN: `localhost:${String(webPort)}`,
        WEB_INTERNAL_ORIGIN: `http://127.0.0.1:${String(revalidateServerPort)}`,
        INTERNAL_REVALIDATE_SECRET: revalidateSecret,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    workerChild.stderr?.on("data", (chunk: Buffer) => {
      workerStderrChunks.push(chunk.toString("utf8"));
      if (workerStderrChunks.length > 50) {
        workerStderrChunks.shift();
      }
    });
    await waitForHttpReady(workerPort, "/readyz", workerChild);
  }, 120_000);

  afterAll(async () => {
    for (const child of [workerChild, disabledWorkerChild, webChild]) {
      if (child && child.exitCode === null) {
        child.kill("SIGTERM");
        await new Promise((r) => setTimeout(r, 400));
      }
    }
    await new Promise<void>((resolveSrv) => {
      if (!notifyServer) {
        resolveSrv();
        return;
      }
      notifyServer.close(() => {
        resolveSrv();
      });
    });
    await new Promise<void>((resolveSrv) => {
      if (!revalidateServer) {
        resolveSrv();
        return;
      }
      revalidateServer.close(() => {
        resolveSrv();
      });
    });

    for (const key of cleanupS3Keys) {
      await storage.deleteObject(key).catch(() => undefined);
    }

    await migratorDb.delete(invitation).where(eq(invitation.organizationId, orgId));
    await migratorDb.delete(member).where(eq(member.organizationId, orgId));
    await migratorDb.delete(organization).where(eq(organization.id, orgId));
    for (const tid of [kalamId, suspId]) {
      if (!tid) continue;
      await migratorDb.delete(outboxEvents).where(eq(outboxEvents.tenantId, tid));
      await migratorDb.delete(orderEvents).where(eq(orderEvents.tenantId, tid));
      await migratorDb.delete(orderItems).where(eq(orderItems.tenantId, tid));
      await migratorDb.delete(orders).where(eq(orders.tenantId, tid));
      await migratorDb.delete(domains).where(eq(domains.tenantId, tid));
      await migratorDb.delete(productMedia).where(eq(productMedia.tenantId, tid));
      await migratorDb.delete(productVariants).where(eq(productVariants.tenantId, tid));
      await migratorDb.delete(products).where(eq(products.tenantId, tid));
      await migratorDb.delete(categories).where(eq(categories.tenantId, tid));
      await migratorDb.delete(deliveryRules).where(eq(deliveryRules.tenantId, tid));
      await migratorDb.delete(tenantProfiles).where(eq(tenantProfiles.tenantId, tid));
      await migratorDb.delete(tenants).where(eq(tenants.id, tid));
    }
    await migratorDb.delete(user).where(eq(user.id, ownerUserId));

    await redis.quit();
    await appPool.end();
    await migratorPool.end();
  });

  it("transcodes JPEG to immutable WebP, revalidates with Host: api.<ROOT_DOMAIN> before raw delete, and handles failures", async () => {
    const rawKey = buildTenantStorageKey(kalamId, "product", "image/jpeg");
    cleanupS3Keys.push(rawKey);
    const jpegBytes = await sharp({
      create: { width: 1600, height: 1200, channels: 3, background: { r: 24, g: 120, b: 90 } },
    })
      .withMetadata({ exif: { IFD0: { ImageDescription: "SecretCameraInfo" } } })
      .jpeg({ quality: 90 })
      .toBuffer();

    await storage.putObject({
      key: rawKey,
      body: jpegBytes,
      contentType: "image/jpeg",
    });

    let mediaId = "";
    failNextRevalidate503 = true;

    await withTenant(
      kalamId,
      async (tx) => {
        const media = await createProductMedia(tx, kalamId, {
          productId,
          storageKey: rawKey,
        });
        expect(media).not.toBeNull();
        if (!media) return;
        mediaId = media.id;
        await enqueueOutboxEvent(tx, kalamId, {
          eventType: "media.product.optimize",
          dedupeKey: buildMediaOptimizeDedupeKey(media.id),
          payload: { mediaId: media.id, rawStorageKey: rawKey },
          nextAttemptAt: new Date(Date.now() - 1000),
        });
      },
      { db: appDb },
    );

    const getMediaDiagnostics = async (): Promise<string> => {
      const [mediaRow] = await migratorDb
        .select()
        .from(productMedia)
        .where(eq(productMedia.id, mediaId));
      const [outboxRow] = await migratorDb
        .select()
        .from(outboxEvents)
        .where(
          and(
            eq(outboxEvents.tenantId, kalamId),
            eq(outboxEvents.dedupeKey, buildMediaOptimizeDedupeKey(mediaId)),
          ),
        );
      return JSON.stringify({
        mediaRow: mediaRow ?? null,
        outboxRow: outboxRow ?? null,
        revalidateCallsCount: revalidateCalls.length,
        workerStderr: workerStderrChunks.join("").slice(-2000),
      });
    };

    // First attempt commits optimized media + hits 503 on revalidate -> rawKey stays intact
    await waitUntil(
      async () => {
        const [row] = await migratorDb
          .select()
          .from(productMedia)
          .where(eq(productMedia.id, mediaId));
        if (row?.mediaStatus === "optimized" && revalidateCalls.length >= 1) {
          return row;
        }
        return null;
      },
      20_000,
      getMediaDiagnostics,
    );

    // Accelerate retry schedule (normally 30s backoff) so attempt 2 runs immediately
    await migratorDb
      .update(outboxEvents)
      .set({ nextAttemptAt: new Date(Date.now() - 1000) })
      .where(
        and(
          eq(outboxEvents.tenantId, kalamId),
          eq(outboxEvents.dedupeKey, buildMediaOptimizeDedupeKey(mediaId)),
        ),
      );

    // Second attempt skips sharp, succeeds revalidate, and deletes rawKey
    const optimizedRow = await waitUntil(
      async () => {
        const [row] = await migratorDb
          .select()
          .from(productMedia)
          .where(eq(productMedia.id, mediaId));
        const rawStillExists = await storage.headObject(rawKey);
        if (row?.mediaStatus === "optimized" && rawStillExists === null) {
          return row;
        }
        return null;
      },
      20_000,
      getMediaDiagnostics,
    );
    cleanupS3Keys.push(optimizedRow.storageKey);

    expect(optimizedRow.storageKey).toMatch(/\.webp$/);
    const webpHead = await storage.headObject(optimizedRow.storageKey);
    expect(webpHead).not.toBeNull();
    const webpBytes = await storage.getObject(optimizedRow.storageKey);
    expect(webpBytes).not.toBeNull();
    if (webpBytes) {
      const meta = await sharp(webpBytes).metadata();
      expect(meta.format).toBe("webp");
      expect(meta.width).toBe(1200);
      expect(meta.exif).toBeUndefined();
    }
    expect(revalidateCalls.some((c) => c.host === `api.localhost:${String(webPort)}`)).toBe(
      true,
    );

    // Corrupt image -> media_status = 'failed', rawKey kept live
    const corruptKey = buildTenantStorageKey(kalamId, "product", "image/jpeg");
    cleanupS3Keys.push(corruptKey);
    await storage.putObject({
      key: corruptKey,
      body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
      contentType: "image/jpeg",
    });

    let corruptMediaId = "";
    await withTenant(
      kalamId,
      async (tx) => {
        const media = await createProductMedia(tx, kalamId, {
          productId,
          storageKey: corruptKey,
        });
        if (!media) return;
        corruptMediaId = media.id;
        await enqueueOutboxEvent(tx, kalamId, {
          eventType: "media.product.optimize",
          dedupeKey: buildMediaOptimizeDedupeKey(media.id),
          payload: { mediaId: media.id, rawStorageKey: corruptKey },
        });
      },
      { db: appDb },
    );

    const failedMedia = await waitUntil(async () => {
      const [row] = await migratorDb
        .select()
        .from(productMedia)
        .where(eq(productMedia.id, corruptMediaId));
      return row?.mediaStatus === "failed" ? row : null;
    });
    expect(failedMedia.storageKey).toBe(corruptKey);
    expect(await storage.headObject(corruptKey)).not.toBeNull();

    // Mid-flight delete cleanup: delete product_media row before worker processes event -> raw object deleted & outbox completed
    const orphanRawKey = buildTenantStorageKey(kalamId, "product", "image/jpeg");
    cleanupS3Keys.push(orphanRawKey);
    await storage.putObject({
      key: orphanRawKey,
      body: jpegBytes,
      contentType: "image/jpeg",
    });
    const orphanMediaId = randomUUID();
    await withTenant(
      kalamId,
      (tx) =>
        enqueueOutboxEvent(tx, kalamId, {
          eventType: "media.product.optimize",
          dedupeKey: buildMediaOptimizeDedupeKey(orphanMediaId),
          payload: { mediaId: orphanMediaId, rawStorageKey: orphanRawKey },
        }),
      { db: appDb },
    );
    await waitUntil(async () => {
      const [evt] = await migratorDb
        .select()
        .from(outboxEvents)
        .where(eq(outboxEvents.dedupeKey, buildMediaOptimizeDedupeKey(orphanMediaId)));
      const rawHead = await storage.headObject(orphanRawKey);
      return evt?.status === "completed" && rawHead === null;
    });
  }, 45_000);

  it("dispatches SMS & Email notifications, dead-letters 4xx on attempt 1, prunes aged outbox rows, and serves /metrics", async () => {
    const cod = await placeGuestCodOrder(
      kalamId,
      {
        lines: [{ variantId, qty: 1 }],
        deliveryZone: "inside_dhaka",
        couponCode: null,
        idempotencyKey: randomUUID(),
        customerName: "Int Buyer",
        customerPhone: "01711223344",
        deliveryAddress: "Dhaka",
        customerNote: "",
      },
      { db: appDb, receiptTokenSecret: receiptSecret },
    );

    await waitUntil(async () => {
      await Promise.resolve();
      return capturedMessages.find(
        (m) =>
          m.channel === "sms" &&
          typeof m.body.sms === "string" &&
          m.body.sms.includes(cod.order.orderNumber),
      );
    });

    const invId = `g6-int-inv-${suffix}`;
    await migratorDb.insert(invitation).values({
      id: invId,
      organizationId: orgId,
      email: "invitee@kalam.test",
      role: "manager",
      status: "pending",
      expiresAt: new Date(Date.now() + 86_400_000),
      inviterId: ownerUserId,
    });
    await withTenant(
      kalamId,
      (tx) =>
        enqueueOutboxEvent(tx, kalamId, {
          eventType: "notification.staff.invitation_created",
          dedupeKey: buildStaffInviteNotificationDedupeKey(invId),
          payload: { invitationId: invId },
        }),
      { db: appDb },
    );

    await waitUntil(async () => {
      await Promise.resolve();
      return capturedMessages.find(
        (m) =>
          m.channel === "email" &&
          Array.isArray(m.body.to) &&
          m.body.to.includes("invitee@kalam.test"),
      );
    });

    // Non-retryable 422 -> dead_letter on attempt 1
    failNextSms422 = true;
    const order422 = await placeGuestCodOrder(
      kalamId,
      {
        lines: [{ variantId, qty: 1 }],
        deliveryZone: "inside_dhaka",
        couponCode: null,
        idempotencyKey: randomUUID(),
        customerName: "422 Buyer",
        customerPhone: "01711223355",
        deliveryAddress: "Dhaka",
        customerNote: "",
      },
      { db: appDb, receiptTokenSecret: receiptSecret },
    );

    const deadRow = await waitUntil(async () => {
      const [row] = await migratorDb
        .select()
        .from(outboxEvents)
        .where(
          eq(outboxEvents.dedupeKey, `notify:order_placed:${order422.order.id}`),
        );
      return row?.status === "dead_letter" ? row : null;
    });
    expect(deadRow.attempts).toBe(1);

    // Aged completed row pruned automatically by retention scheduler
    const [agedCompleted] = await migratorDb
      .insert(outboxEvents)
      .values({
        tenantId: kalamId,
        eventType: "domain.host_cache.invalidate",
        payloadJson: { hostname: "prune-me.example", reason: "verified" },
        status: "completed",
        processedAt: new Date(Date.now() - 10 * 86_400_000),
      })
      .returning();
    if (agedCompleted) {
      await waitUntil(async () => {
        const [found] = await migratorDb
          .select()
          .from(outboxEvents)
          .where(eq(outboxEvents.id, agedCompleted.id));
        return found ? false : true;
      });
    }

    const metricsRes = await sendHttpRequest({
      port: workerPort,
      path: "/metrics",
    });
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.body).toContain("haatghor_bullmq_jobs");
    expect(metricsRes.body).toContain("haatghor_outbox_processed_total");
    expect(metricsRes.body).toContain("haatghor_media_transcode_duration_seconds");
    expect(metricsRes.body).toContain("haatghor_outbox_pruned_total");
    expect(metricsRes.body).not.toContain(kalamId);
  }, 45_000);

  it("checks Valkey host cache and tenant.status === active in /api/internal/tls/ask", async () => {
    const customDomain = `shop-${suffix}.kalambrand.example`;
    const createdDom = await withTenant(
      kalamId,
      (tx) => createPendingDomain(tx, kalamId, customDomain),
      { db: appDb },
    );
    await verifyTenantDomain(kalamId, createdDom.id, {
      db: appDb,
      cnameTarget: "shops.localhost",
      rootDomain: `localhost:${String(webPort)}`,
      dnsResolver: {
        resolveCname: async () => {
          await Promise.resolve();
          return ["shops.localhost"];
        },
        resolveTxt: async () => {
          await Promise.resolve();
          return [[`haatghor-verify=${createdDom.verificationToken ?? ""}`]];
        },
      },
    });

    const askRes1 = await sendHttpRequest({
      port: webPort,
      path: `/api/internal/tls/ask?domain=${encodeURIComponent(customDomain)}`,
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        Authorization: `Bearer ${tlsSecret}`,
      },
    });
    expect(askRes1.status).toBe(200);

    // Suspended tenant cached hit in Valkey must return 403
    const suspDomain = `susp-${suffix}.kalambrand.example`;
    await redis.set(
      buildHostCacheKey(suspDomain),
      JSON.stringify({ tenantId: suspId, slug: suspSlug, status: "suspended" }),
      "EX",
      300,
    );
    const askSusp = await sendHttpRequest({
      port: webPort,
      path: `/api/internal/tls/ask?domain=${encodeURIComponent(suspDomain)}`,
      headers: {
        Host: `api.localhost:${String(webPort)}`,
        Authorization: `Bearer ${tlsSecret}`,
      },
    });
    expect(askSusp.status).toBe(403);
  });

  it("completes notification outbox events as no-op when SMS_ENABLED=false and EMAIL_ENABLED=false", async () => {
    if (workerChild && workerChild.exitCode === null) {
      workerChild.kill("SIGTERM");
      await new Promise((r) => setTimeout(r, 400));
      workerChild = null;
    }

    const repoRoot = resolve(import.meta.dirname, "../..");
    const workerDir = resolve(repoRoot, "apps/worker");
    disabledWorkerChild = spawn(
      process.execPath,
      [resolve(workerDir, "dist/index.js")],
      {
        cwd: workerDir,
        env: {
          ...process.env,
          DATABASE_URL: workerAppUrl,
          VALKEY_URL: workerValkeyUrl,
          VALKEY_QUEUE_URL: workerValkeyUrl,
          WORKER_HOST: "127.0.0.1",
          WORKER_PORT: String(disabledWorkerPort),
          WORKER_OUTBOX_POLL_INTERVAL_MS: "500",
          SMS_ENABLED: "false",
          EMAIL_ENABLED: "false",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    await waitForHttpReady(disabledWorkerPort, "/readyz", disabledWorkerChild);

    const beforeCount = capturedMessages.length;
    const codDisabled = await placeGuestCodOrder(
      kalamId,
      {
        lines: [{ variantId, qty: 1 }],
        deliveryZone: "inside_dhaka",
        couponCode: null,
        idempotencyKey: randomUUID(),
        customerName: "Disabled Channel Buyer",
        customerPhone: "01711223366",
        deliveryAddress: "Dhaka",
        customerNote: "",
      },
      { db: appDb, receiptTokenSecret: receiptSecret },
    );

    const completedRow = await waitUntil(async () => {
      const [row] = await migratorDb
        .select()
        .from(outboxEvents)
        .where(
          eq(outboxEvents.dedupeKey, `notify:order_placed:${codDisabled.order.id}`),
        );
      return row?.status === "completed" ? row : null;
    });
    expect(completedRow.status).toBe("completed");
    expect(capturedMessages.length).toBe(beforeCount);
  }, 45_000);
});
