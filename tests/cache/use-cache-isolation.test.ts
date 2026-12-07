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
import { domains, tenantProfiles, tenants } from "@haatghor/db/schema";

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

async function createTcpStallServer(): Promise<{
  port: number;
  close: () => Promise<void>;
}> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => {
      sockets.delete(socket);
    });
    // Intentionally accept and hold the TCP connection without writing bytes.
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.on("error", rejectListen);
    server.listen(0, "127.0.0.1", () => {
      resolveListen();
    });
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to resolve TCP stall server port.");
  }

  return {
    port: address.port,
    close: async () => {
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise<void>((resolveClose) => {
        server.close(() => {
          resolveClose();
        });
      });
    },
  };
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

describe("Next.js 16.5 Cold-Start 'use cache' & Proxy Isolation (next start)", () => {
  const repoRoot = resolve(import.meta.dirname, "../..");
  const webDir = resolve(repoRoot, "apps/web");
  const runSuffix = randomUUID().slice(0, 8);
  const alphaSlug = `cache-alpha-${runSuffix}`;
  const betaSlug = `cache-beta-${runSuffix}`;
  const suspendedSlug = `cache-susp-${runSuffix}`;
  const alphaCustomDomain = `alpha-cache-${runSuffix}.example.com`;
  const unverifiedCustomDomain = `unverified-cache-${runSuffix}.example.com`;
  const revalidateSecret = `test-revalidate-secret-${runSuffix}-0123456789`;

  let migratorPool!: Pool;
  let initializedMigratorPool = false;
  let migratorDb!: DbClient;
  let valkeyClient!: Redis;
  let initializedValkey = false;

  let tenantAId = "";
  let tenantBId = "";
  let suspendedTenantId = "";

  let mainPort = 0;
  let mainServer:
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
        "DATABASE_URL and DATABASE_MIGRATOR_URL are required for cache isolation tests.",
      );
    }

    const appTestUrl = toTestDatabaseUrl(rawAppUrl, "DATABASE_URL");
    const migratorTestUrl = toTestDatabaseUrl(
      rawMigratorUrl,
      "DATABASE_MIGRATOR_URL",
    );

    migratorPool = createDbPool(migratorTestUrl, { max: 2 });
    initializedMigratorPool = true;
    migratorDb = createDbClient(migratorPool);

    valkeyClient = new Redis(valkeyUrl, {
      commandTimeout: 500,
      maxRetriesPerRequest: 1,
    });
    initializedValkey = true;

    const [insertedAlpha] = await migratorDb
      .insert(tenants)
      .values({ slug: alphaSlug, status: "active" })
      .returning({ id: tenants.id });
    const [insertedBeta] = await migratorDb
      .insert(tenants)
      .values({ slug: betaSlug, status: "active" })
      .returning({ id: tenants.id });
    const [insertedSuspended] = await migratorDb
      .insert(tenants)
      .values({ slug: suspendedSlug, status: "suspended" })
      .returning({ id: tenants.id });

    if (!insertedAlpha || !insertedBeta || !insertedSuspended) {
      throw new Error("Failed to seed cache isolation tenants.");
    }

    tenantAId = insertedAlpha.id;
    tenantBId = insertedBeta.id;
    suspendedTenantId = insertedSuspended.id;

    await migratorDb.insert(domains).values([
      {
        tenantId: tenantAId,
        hostname: alphaCustomDomain,
        verifiedAt: new Date(),
      },
      {
        tenantId: tenantAId,
        hostname: unverifiedCustomDomain,
        verifiedAt: null,
      },
    ]);

    await migratorDb.insert(tenantProfiles).values([
      {
        tenantId: tenantAId,
        displayName: `Alpha Silk Loom ${runSuffix}`,
        tagline: "Original Alpha Tagline",
      },
      {
        tenantId: tenantBId,
        displayName: `Beta Terracotta Craft ${runSuffix}`,
        tagline: "Original Beta Tagline",
      },
      {
        tenantId: suspendedTenantId,
        displayName: `Suspended Secret Store ${runSuffix}`,
        tagline: "Must never be rendered",
      },
    ]);

    if (!existsSync(resolve(webDir, ".next/BUILD_ID"))) {
      await runNextBuild(webDir);
    }

    mainPort = await getFreePort();
    mainServer = await startNextServer({
      webDir,
      port: mainPort,
      env: {
        DATABASE_URL: appTestUrl,
        VALKEY_URL: valkeyUrl,
        ROOT_DOMAIN: `localhost:${String(mainPort)}`,
        TRUST_PROXY_HEADERS: "false",
        INTERNAL_REVALIDATE_SECRET: revalidateSecret,
      },
    });
  }, 180_000);

  afterAll(async () => {
    if (mainServer) {
      const serverLogs = mainServer.getLogs();
      await mainServer.stop();
      if (process.exitCode && serverLogs) {
        console.error("next start logs:\n" + serverLogs);
      }
    }
    if (initializedValkey) {
      await valkeyClient.del(
        `routing:host:${alphaSlug}.localhost`,
        `routing:host:${betaSlug}.localhost`,
        `routing:host:${suspendedSlug}.localhost`,
        `routing:host:${alphaCustomDomain}`,
        `routing:host:${unverifiedCustomDomain}`,
        `routing:host:unknown-${runSuffix}.localhost`,
      );
      await valkeyClient.quit();
    }
    if (initializedMigratorPool) {
      const tenantIds = [tenantAId, tenantBId, suspendedTenantId].filter(
        Boolean,
      );
      if (tenantIds.length > 0) {
        await migratorPool.query(
          "DELETE FROM public.tenant_profiles WHERE tenant_id = ANY($1::uuid[])",
          [tenantIds],
        );
        await migratorPool.query(
          "DELETE FROM public.domains WHERE tenant_id = ANY($1::uuid[])",
          [tenantIds],
        );
        await migratorPool.query(
          "DELETE FROM public.tenants WHERE id = ANY($1::uuid[])",
          [tenantIds],
        );
      }
      await migratorPool.end();
    }
  });

  it("isolates cold-start 'use cache' profiles across concurrent tenants and custom domains", async () => {
    const [alphaRes, betaRes, customDomainRes] = await Promise.all([
      sendHttpRequest({
        port: mainPort,
        path: "/",
        headers: { Host: `${alphaSlug}.localhost:${String(mainPort)}` },
      }),
      sendHttpRequest({
        port: mainPort,
        path: "/",
        headers: { Host: `${betaSlug}.localhost:${String(mainPort)}` },
      }),
      sendHttpRequest({
        port: mainPort,
        path: "/",
        headers: { Host: `${alphaCustomDomain}:${String(mainPort)}` },
      }),
    ]);

    expect(alphaRes.status).toBe(200);
    expect(alphaRes.headers["cache-control"]).toBe("private, no-cache");
    expect(alphaRes.body).toContain(`Alpha Silk Loom ${runSuffix}`);
    expect(alphaRes.body).not.toContain(`Beta Terracotta Craft ${runSuffix}`);

    expect(betaRes.status).toBe(200);
    expect(betaRes.headers["cache-control"]).toBe("private, no-cache");
    expect(betaRes.body).toContain(`Beta Terracotta Craft ${runSuffix}`);
    expect(betaRes.body).not.toContain(`Alpha Silk Loom ${runSuffix}`);

    expect(customDomainRes.status).toBe(200);
    expect(customDomainRes.body).toContain(`Alpha Silk Loom ${runSuffix}`);
  });

  it("invalidates only the targeted tenant via POST /api/internal/revalidate on api.<ROOT_DOMAIN>", async () => {
    const updatedAlphaName = `Alpha Jamdani Updated ${runSuffix}`;
    await migratorDb
      .update(tenantProfiles)
      .set({ displayName: updatedAlphaName, updatedAt: new Date() })
      .where(eq(tenantProfiles.tenantId, tenantAId));

    // Before revalidation, 'use cache' serves the cached profile
    const cachedBefore = await sendHttpRequest({
      port: mainPort,
      path: "/",
      headers: { Host: `${alphaSlug}.localhost:${String(mainPort)}` },
    });
    expect(cachedBefore.status).toBe(200);
    expect(cachedBefore.body).toContain(`Alpha Silk Loom ${runSuffix}`);

    // Revalidate route must 404 on non-api hosts (e.g., tenant or marketing host)
    const wrongHostRevalidate = await sendHttpRequest({
      port: mainPort,
      path: "/api/internal/revalidate",
      method: "POST",
      headers: {
        Host: `${alphaSlug}.localhost:${String(mainPort)}`,
        Authorization: `Bearer ${revalidateSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ tenantId: tenantAId, scope: "profile" }),
    });
    expect(wrongHostRevalidate.status).toBe(404);

    // Invalid bearer token must return 401
    const unauthRevalidate = await sendHttpRequest({
      port: mainPort,
      path: "/api/internal/revalidate",
      method: "POST",
      headers: {
        Host: `api.localhost:${String(mainPort)}`,
        Authorization: "Bearer wrong-secret",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ tenantId: tenantAId, scope: "profile" }),
    });
    expect(unauthRevalidate.status).toBe(401);

    // Valid bearer token on api.<ROOT_DOMAIN> purges only tenantA profile tag
    const validRevalidate = await sendHttpRequest({
      port: mainPort,
      path: "/api/internal/revalidate",
      method: "POST",
      headers: {
        Host: `api.localhost:${String(mainPort)}`,
        Authorization: `Bearer ${revalidateSecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ tenantId: tenantAId, scope: "profile" }),
    });
    expect(validRevalidate.status).toBe(200);
    expect(JSON.parse(validRevalidate.body)).toEqual({
      revalidated: true,
      tag: `tenant:${tenantAId}:profile`,
    });

    const alphaAfter = await sendHttpRequest({
      port: mainPort,
      path: "/",
      headers: { Host: `${alphaSlug}.localhost:${String(mainPort)}` },
    });
    expect(alphaAfter.status).toBe(200);
    expect(alphaAfter.body).toContain(updatedAlphaName);

    const betaAfter = await sendHttpRequest({
      port: mainPort,
      path: "/",
      headers: { Host: `${betaSlug}.localhost:${String(mainPort)}` },
    });
    expect(betaAfter.status).toBe(200);
    expect(betaAfter.body).toContain(`Beta Terracotta Craft ${runSuffix}`);
  });

  it("enforces 403 suspended responses, 404 internal/unverified/API guards, and 400 invalid host checks", async () => {
    const suspendedRes = await sendHttpRequest({
      port: mainPort,
      path: "/",
      headers: { Host: `${suspendedSlug}.localhost:${String(mainPort)}` },
    });
    expect(suspendedRes.status).toBe(403);
    expect(suspendedRes.headers["cache-control"]).toBe("no-store");
    expect(suspendedRes.body).not.toContain(`Suspended Secret Store ${runSuffix}`);

    // Direct /hg-internal/* spoof attempt with forged x-haatghor-tenant-id
    const spoofRes = await sendHttpRequest({
      port: mainPort,
      path: `/hg-internal/sites/${tenantAId}`,
      headers: {
        Host: `app.localhost:${String(mainPort)}`,
        "x-haatghor-tenant-id": tenantAId,
      },
    });
    expect(spoofRes.status).toBe(404);

    // Direct /_dev/* in production (next start) returns 404
    const devRes = await sendHttpRequest({
      port: mainPort,
      path: "/_dev/debug",
      headers: { Host: `localhost:${String(mainPort)}` },
    });
    expect(devRes.status).toBe(404);

    // Unverified custom domain returns 404 and writes __MISS__ sentinel to Valkey
    const unverifiedRes = await sendHttpRequest({
      port: mainPort,
      path: "/",
      headers: { Host: `${unverifiedCustomDomain}:${String(mainPort)}` },
    });
    expect(unverifiedRes.status).toBe(404);
    expect(
      await valkeyClient.get(`routing:host:${unverifiedCustomDomain}`),
    ).toBe("__MISS__");

    // Unknown subdomain returns 404 and writes __MISS__ sentinel to Valkey
    const unknownHost = `unknown-${runSuffix}.localhost`;
    const unknownRes = await sendHttpRequest({
      port: mainPort,
      path: "/",
      headers: { Host: `${unknownHost}:${String(mainPort)}` },
    });
    expect(unknownRes.status).toBe(404);
    expect(await valkeyClient.get(`routing:host:${unknownHost}`)).toBe(
      "__MISS__",
    );

    // Default-deny API surface matrix
    const marketingApiRes = await sendHttpRequest({
      port: mainPort,
      path: "/api/internal/revalidate",
      method: "POST",
      headers: { Host: `localhost:${String(mainPort)}` },
    });
    expect(marketingApiRes.status).toBe(404);

    const apiNonApiPathRes = await sendHttpRequest({
      port: mainPort,
      path: "/",
      headers: { Host: `api.localhost:${String(mainPort)}` },
    });
    expect(apiNonApiPathRes.status).toBe(404);

    const tenantDisallowedApiRes = await sendHttpRequest({
      port: mainPort,
      path: "/api/dashboard/orders",
      headers: { Host: `${alphaSlug}.localhost:${String(mainPort)}` },
    });
    expect(tenantDisallowedApiRes.status).toBe(404);

    // IP literal host returns 400
    const ipLiteralRes = await sendHttpRequest({
      port: mainPort,
      path: "/",
      headers: { Host: `127.0.0.1:${String(mainPort)}` },
    });
    expect(ipLiteralRes.status).toBe(400);
  });

  it("handles Valkey 150ms stall fallback and 503 Retry-After: 5 proxy pool timeout while /api/health stays 200", async () => {
    const rawAppUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
    if (!rawAppUrl) {
      throw new Error("DATABASE_URL is required.");
    }
    const appTestUrl = toTestDatabaseUrl(rawAppUrl, "DATABASE_URL");

    const valkeyStall = await createTcpStallServer();
    const dbStall = await createTcpStallServer();
    const valkeyStallPort = await getFreePort();
    const dbStallPort = await getFreePort();

    let valkeyStallServer: { stop: () => Promise<void> } | undefined;
    let dbStallServer: { stop: () => Promise<void> } | undefined;

    try {
      // 1) Valkey stalled, PG healthy -> falls back cleanly at ~150ms
      valkeyStallServer = await startNextServer({
        webDir,
        port: valkeyStallPort,
        env: {
          DATABASE_URL: appTestUrl,
          VALKEY_URL: `redis://127.0.0.1:${String(valkeyStall.port)}`,
          ROOT_DOMAIN: `localhost:${String(valkeyStallPort)}`,
          TRUST_PROXY_HEADERS: "false",
          INTERNAL_REVALIDATE_SECRET: revalidateSecret,
        },
      });

      const startMs = Date.now();
      const fallbackRes = await sendHttpRequest({
        port: valkeyStallPort,
        path: "/",
        headers: { Host: `${betaSlug}.localhost:${String(valkeyStallPort)}` },
      });
      const elapsedMs = Date.now() - startMs;

      expect(fallbackRes.status).toBe(200);
      expect(fallbackRes.body).toContain(`Beta Terracotta Craft ${runSuffix}`);
      expect(elapsedMs).toBeLessThan(3000);

      const healthDuringValkeyStall = await sendHttpRequest({
        port: valkeyStallPort,
        path: "/api/health",
        headers: { Host: `localhost:${String(valkeyStallPort)}` },
      });
      expect(healthDuringValkeyStall.status).toBe(200);

      // 2) Both Valkey and proxy DB pool stalled -> 503 Retry-After: 5, /api/health still 200
      const stalledPgUrl = new URL(appTestUrl);
      stalledPgUrl.hostname = "127.0.0.1";
      stalledPgUrl.port = String(dbStall.port);

      dbStallServer = await startNextServer({
        webDir,
        port: dbStallPort,
        env: {
          DATABASE_URL: stalledPgUrl.toString(),
          VALKEY_URL: `redis://127.0.0.1:${String(valkeyStall.port)}`,
          ROOT_DOMAIN: `localhost:${String(dbStallPort)}`,
          TRUST_PROXY_HEADERS: "false",
          INTERNAL_REVALIDATE_SECRET: revalidateSecret,
        },
      });

      const saturatedRes = await sendHttpRequest({
        port: dbStallPort,
        path: "/",
        headers: { Host: `${alphaSlug}.localhost:${String(dbStallPort)}` },
      });
      expect(saturatedRes.status).toBe(503);
      expect(saturatedRes.headers["retry-after"]).toBe("5");

      const healthDuringDbStall = await sendHttpRequest({
        port: dbStallPort,
        path: "/api/health",
        headers: { Host: `localhost:${String(dbStallPort)}` },
      });
      expect(healthDuringDbStall.status).toBe(200);
    } finally {
      if (dbStallServer) {
        await dbStallServer.stop();
      }
      if (valkeyStallServer) {
        await valkeyStallServer.stop();
      }
      await dbStall.close();
      await valkeyStall.close();
    }
  }, 120_000);
});
