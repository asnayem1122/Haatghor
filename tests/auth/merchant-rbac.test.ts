import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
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
  organization,
  outboxEvents,
  productMedia,
  products,
  productVariants,
  tenantProfiles,
  tenants,
  user,
  volumeBundles,
} from "@haatghor/db/schema";

interface HttpResult {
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

function toTestDatabaseUrl(connectionString: string): string {
  const parsed = new URL(connectionString);
  if (parsed.pathname === "/haatghor" || parsed.pathname === "/") {
    parsed.pathname = "/haatghor_test";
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
          reject(new Error("Port allocation failed."));
        });
        return;
      }
      const { port } = addr;
      server.close((err) => {
        if (err) {
          reject(err);
        } else {
          resolvePort(port);
        }
      });
    });
  });
}

async function httpRequest(
  port: number,
  hostHeader: string,
  method: string,
  path: string,
  options?: { cookie?: string; json?: unknown },
): Promise<HttpResult> {
  return new Promise((resolveReq, reject) => {
    const bodyStr =
      options?.json !== undefined ? JSON.stringify(options.json) : undefined;
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path,
        headers: {
          Host: hostHeader,
          ...(options?.cookie ? { Cookie: options.cookie } : {}),
          ...(bodyStr !== undefined
            ? {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(bodyStr),
              }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          resolveReq({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    if (bodyStr !== undefined) {
      req.write(bodyStr);
    }
    req.end();
  });
}

function extractCookies(setCookieHeader: string[] | string | undefined): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  return list
    .map((entry) => entry.split(";")[0]?.trim() ?? "")
    .filter(Boolean)
    .join("; ");
}

async function waitForHealth(
  port: number,
  child: ChildProcess,
  getLogs: () => string,
): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(
        `next start exited early (${String(child.exitCode)}):\n${getLogs()}`,
      );
    }
    try {
      const res = await httpRequest(
        port,
        `localhost:${String(port)}`,
        "GET",
        "/api/health",
      );
      if (res.status === 200) {
        return;
      }
    } catch {
      // Server booting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(
    `next start did not become healthy within 30s:\n${getLogs()}`,
  );
}

async function stopChildProcess(child: ChildProcess | undefined): Promise<void> {
  if (!child || child.exitCode !== null) {
    return;
  }
  await new Promise<void>((resolveStop) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolveStop();
    }, 5_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolveStop();
    });
    child.kill("SIGTERM");
  });
}

function asciiBytes(str: string): number[] {
  return Array.from(str, (ch) => ch.charCodeAt(0));
}

describe("Merchant Auth, Origin Cookies, RBAC & Media Pipeline (next start)", () => {
  let serverProc: ChildProcess | undefined;
  let serverLogs = "";
  let serverPort = 0;
  let appHost = "";

  function assertStatus(
    res: { status: number; body: string },
    expected: number,
    label: string,
  ): void {
    if (res.status !== expected) {
      throw new Error(
        `${label} expected HTTP ${String(expected)} but got ${String(res.status)}\nBody: ${res.body}\nServer logs:\n${serverLogs.slice(-4000)}`,
      );
    }
    expect(res.status).toBe(expected);
  }

  async function signUpEmailWithRateLimitRetry(
    name: string,
    email: string,
    password: string,
    label: string,
  ): Promise<HttpResult> {
    const payload = { name, email, password };
    let res = await httpRequest(
      serverPort,
      appHost,
      "POST",
      "/api/auth/sign-up/email",
      { json: payload },
    );
    if (res.status === 429) {
      const retryHeader = res.headers["retry-after"];
      const retrySeconds = Number(
        Array.isArray(retryHeader) ? retryHeader[0] : retryHeader,
      );
      const waitSeconds =
        Number.isFinite(retrySeconds) && retrySeconds > 0
          ? Math.min(retrySeconds, 15)
          : 11;
      await new Promise<void>((r) => setTimeout(r, waitSeconds * 1000 + 250));
      res = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/auth/sign-up/email",
        { json: payload },
      );
    }
    assertStatus(res, 200, label);
    return res;
  }
  let migratorPool: Pool | undefined;
  let migratorDb: (DbClient & { $client: Pool }) | undefined;

  const createdTenantIds: string[] = [];
  const createdUserEmails: string[] = [];

  beforeAll(async () => {
    loadEnvFallback(resolve(process.cwd(), ".env.local"));
    loadEnvFallback(resolve(process.cwd(), ".env"));

    migratorPool = createDbPool(
      toTestDatabaseUrl(
        process.env.DATABASE_MIGRATOR_URL ??
          "postgresql://haatghor_migrator:haatghor_migrator_dev@localhost:5432/haatghor_test",
      ),
      { max: 2 },
    );
    migratorDb = createDbClient(migratorPool);

    serverPort = await getFreePort();
    appHost = `app.localhost:${String(serverPort)}`;

    const webDir = resolve(process.cwd(), "apps/web");
    const nextBin = resolve(webDir, "node_modules/next/dist/bin/next");

    serverLogs = "";
    const child = spawn(
      process.execPath,
      [nextBin, "start", "-H", "127.0.0.1", "-p", String(serverPort)],
      {
        cwd: webDir,
        env: {
          ...process.env,
          NODE_ENV: "production",
          HOSTNAME: "localhost",
          PORT: String(serverPort),
          DATABASE_URL: toTestDatabaseUrl(
            process.env.DATABASE_URL ??
              "postgresql://haatghor_app:haatghor_app_dev@localhost:5432/haatghor_test",
          ),
          ROOT_DOMAIN: `localhost:${String(serverPort)}`,
          BETTER_AUTH_URL: `http://${appHost}`,
          BETTER_AUTH_SECRET:
            process.env.BETTER_AUTH_SECRET ??
            "ci-test-better-auth-secret-0123456789",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    child.stdout.on("data", (chunk: Buffer) => {
      serverLogs += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      serverLogs += chunk.toString("utf8");
    });
    serverProc = child;

    await waitForHealth(serverPort, child, () => serverLogs);
  }, 120_000);

  afterAll(async () => {
    await stopChildProcess(serverProc);
    if (migratorDb) {
      for (const tid of createdTenantIds) {
        await migratorDb
          .delete(outboxEvents)
          .where(eq(outboxEvents.tenantId, tid));
        await migratorDb
          .delete(productMedia)
          .where(eq(productMedia.tenantId, tid));
        await migratorDb
          .delete(productVariants)
          .where(eq(productVariants.tenantId, tid));
        await migratorDb
          .delete(volumeBundles)
          .where(eq(volumeBundles.tenantId, tid));
        await migratorDb.delete(products).where(eq(products.tenantId, tid));
        await migratorDb.delete(categories).where(eq(categories.tenantId, tid));
        await migratorDb.delete(coupons).where(eq(coupons.tenantId, tid));
        await migratorDb
          .delete(deliveryRules)
          .where(eq(deliveryRules.tenantId, tid));
        await migratorDb
          .delete(tenantProfiles)
          .where(eq(tenantProfiles.tenantId, tid));
        await migratorDb
          .delete(organization)
          .where(eq(organization.tenantId, tid));
        await migratorDb.delete(tenants).where(eq(tenants.id, tid));
      }
      for (const email of createdUserEmails) {
        await migratorDb.delete(user).where(eq(user.email, email));
      }
    }
    if (migratorPool) {
      await migratorPool.end();
    }
  }, 30_000);

  it(
    "enforces HostOnly cookies, onboarding, RBAC, invites, suspension, and MinIO media pipeline",
    async () => {
      const suffix = randomUUID().slice(0, 8);
      const ownerEmail = `owner-${suffix}@example.com`;
      const managerEmail = `manager-${suffix}@example.com`;
      const packerEmail = `packer-${suffix}@example.com`;
      const sellerBEmail = `sellerb-${suffix}@example.com`;
      createdUserEmails.push(ownerEmail, managerEmail, packerEmail, sellerBEmail);

      // 1. Owner sign-up -> HostOnly, HttpOnly, SameSite=Lax
      const signUpOwner = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/auth/sign-up/email",
        {
          json: {
            name: "Owner A",
            email: ownerEmail,
            password: "Password#1234",
          },
        },
      );
      assertStatus(signUpOwner, 200, "signUpOwner");
      const rawSetCookie = signUpOwner.headers["set-cookie"] ?? [];
      const joinedSetCookie = Array.isArray(rawSetCookie)
        ? rawSetCookie.join("\n")
        : rawSetCookie;
      expect(joinedSetCookie).toContain("HttpOnly");
      expect(joinedSetCookie.toLowerCase()).toContain("samesite=lax");
      expect(joinedSetCookie.toLowerCase()).not.toContain("domain=");

      const ownerCookie = extractCookies(signUpOwner.headers["set-cookie"]);

      // 2. Direct external POST /api/auth/organization/create blocked with 403
      const directOrgCreate = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/auth/organization/create",
        {
          cookie: ownerCookie,
          json: { name: "Bypass", slug: `bypass-${suffix}` },
        },
      );
      expect(directOrgCreate.status).toBe(403);

      // 3. Provision Store A
      const slugA = `shopa-${suffix}`;
      const provisionA = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/dashboard/store/provision",
        {
          cookie: ownerCookie,
          json: {
            slug: slugA,
            displayName: "Shop A",
            tagline: "Craft",
            themePreset: "warm-craft",
            accentHex: "#9A3412",
            defaultLocale: "en",
          },
        },
      );
      expect(provisionA.status).toBe(201);
      const provBodyA = JSON.parse(provisionA.body) as {
        tenantId: string;
        organizationId: string;
      };
      createdTenantIds.push(provBodyA.tenantId);

      // Fresh sign-in auto-activates sole organization
      const signInOwner = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/auth/sign-in/email",
        {
          json: { email: ownerEmail, password: "Password#1234" },
        },
      );
      expect(signInOwner.status).toBe(200);
      const ownerFreshCookie = extractCookies(signInOwner.headers["set-cookie"]);

      // Owner cannot mutate slug or delete org
      const slugUpdate = await httpRequest(
        serverPort,
        appHost,
        "PATCH",
        "/api/dashboard/store/profile",
        {
          cookie: ownerFreshCookie,
          json: { slug: "hacked-slug" },
        },
      );
      expect(slugUpdate.status).toBe(403);

      const orgDelete = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/auth/organization/delete",
        {
          cookie: ownerFreshCookie,
          json: { organizationId: provBodyA.organizationId },
        },
      );
      expect(orgDelete.status).toBe(403);

      // 4. Invite manager & packer -> accept invitations
      const inviteManager = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/dashboard/staff",
        {
          cookie: ownerFreshCookie,
          json: { email: managerEmail, role: "manager" },
        },
      );
      expect(inviteManager.status).toBe(201);
      const managerInviteId = (
        JSON.parse(inviteManager.body) as { invitationId: string }
      ).invitationId;

      const invitePacker = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/dashboard/staff",
        {
          cookie: ownerFreshCookie,
          json: { email: packerEmail, role: "packer" },
        },
      );
      expect(invitePacker.status).toBe(201);
      const packerInviteId = (
        JSON.parse(invitePacker.body) as { invitationId: string }
      ).invitationId;

      const signUpMgr = await signUpEmailWithRateLimitRetry(
        "Manager A",
        managerEmail,
        "Password#1234",
        "signUpMgr",
      );
      const mgrCookie = extractCookies(signUpMgr.headers["set-cookie"]);
      const acceptMgr = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/auth/organization/accept-invitation",
        { cookie: mgrCookie, json: { invitationId: managerInviteId } },
      );
      assertStatus(acceptMgr, 200, "acceptMgr");

      const signUpPacker = await signUpEmailWithRateLimitRetry(
        "Packer A",
        packerEmail,
        "Password#1234",
        "signUpPacker",
      );
      const packerCookie = extractCookies(signUpPacker.headers["set-cookie"]);
      const acceptPacker = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/auth/organization/accept-invitation",
        { cookie: packerCookie, json: { invitationId: packerInviteId } },
      );
      assertStatus(acceptPacker, 200, "acceptPacker");

      // 5. Manager RBAC: can create category & product, blocked 403 on staff & Better Auth invite
      const mgrCat = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/dashboard/categories",
        {
          cookie: mgrCookie,
          json: { slug: "panjabi", nameEn: "Panjabi" },
        },
      );
      expect(mgrCat.status).toBe(201);
      const catId = (JSON.parse(mgrCat.body) as { category: { id: string } })
        .category.id;

      const mgrProd = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/dashboard/products",
        {
          cookie: mgrCookie,
          json: {
            categoryId: catId,
            slug: "cotton-panjabi",
            titleEn: "Cotton Panjabi",
            status: "active",
          },
        },
      );
      expect(mgrProd.status).toBe(201);
      const prodId = (JSON.parse(mgrProd.body) as { product: { id: string } })
        .product.id;

      const mgrStaffForbidden = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/dashboard/staff",
        {
          cookie: mgrCookie,
          json: { email: "extra@example.com", role: "packer" },
        },
      );
      expect(mgrStaffForbidden.status).toBe(403);

      const mgrBetterAuthInvite = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/auth/organization/invite-member",
        {
          cookie: mgrCookie,
          json: {
            email: "extra@example.com",
            role: "packer",
            organizationId: provBodyA.organizationId,
          },
        },
      );
      expect(mgrBetterAuthInvite.status).toBe(403);

      // 6. Packer RBAC: read-only GET 200, mutations 403
      const packerRead = await httpRequest(
        serverPort,
        appHost,
        "GET",
        "/api/dashboard/products",
        { cookie: packerCookie },
      );
      expect(packerRead.status).toBe(200);

      const packerWrite = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/dashboard/categories",
        {
          cookie: packerCookie,
          json: { slug: "blocked", nameEn: "Blocked" },
        },
      );
      expect(packerWrite.status).toBe(403);

      // 7. End-to-end MinIO presign -> PUT -> confirm (valid + duplicate 409 + spoofed 400 + delete)
      const webpBytes = new Uint8Array([
        ...asciiBytes("RIFF"),
        0x24,
        0x00,
        0x00,
        0x00,
        ...asciiBytes("WEBP"),
        ...asciiBytes("VP8 "),
        0x00,
        0x00,
        0x00,
        0x00,
      ]);
      const presignRes = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/dashboard/media/presign",
        {
          cookie: mgrCookie,
          json: {
            purpose: "product",
            mimeType: "image/webp",
            byteSize: webpBytes.byteLength,
          },
        },
      );
      expect(presignRes.status).toBe(200);
      const presignData = JSON.parse(presignRes.body) as {
        uploadUrl: string;
        storageKey: string;
      };

      const s3Put = await fetch(presignData.uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": "image/webp",
          "Content-Length": String(webpBytes.byteLength),
        },
        body: webpBytes,
      });
      expect(s3Put.ok).toBe(true);

      const confirmRes = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/dashboard/media/confirm",
        {
          cookie: mgrCookie,
          json: {
            purpose: "product",
            storageKey: presignData.storageKey,
            expectedMime: "image/webp",
            productId: prodId,
          },
        },
      );
      expect(confirmRes.status).toBe(201);
      const mediaId = (
        JSON.parse(confirmRes.body) as { media: { id: string } }
      ).media.id;

      // Duplicate replay -> 409
      const replayRes = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/dashboard/media/confirm",
        {
          cookie: mgrCookie,
          json: {
            purpose: "product",
            storageKey: presignData.storageKey,
            expectedMime: "image/webp",
            productId: prodId,
          },
        },
      );
      expect(replayRes.status).toBe(409);

      // Spoofed PNG bytes -> 400 and auto-deleted from MinIO
      const spoofBytes = new Uint8Array(asciiBytes("plain text masquerading as png"));
      const spoofPresign = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/dashboard/media/presign",
        {
          cookie: mgrCookie,
          json: {
            purpose: "product",
            mimeType: "image/png",
            byteSize: spoofBytes.byteLength,
          },
        },
      );
      expect(spoofPresign.status).toBe(200);
      const spoofData = JSON.parse(spoofPresign.body) as {
        uploadUrl: string;
        storageKey: string;
      };
      const spoofPut = await fetch(spoofData.uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": "image/png",
          "Content-Length": String(spoofBytes.byteLength),
        },
        body: spoofBytes,
      });
      expect(spoofPut.ok).toBe(true);

      const spoofConfirm = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/dashboard/media/confirm",
        {
          cookie: mgrCookie,
          json: {
            purpose: "product",
            storageKey: spoofData.storageKey,
            expectedMime: "image/png",
            productId: prodId,
          },
        },
      );
      expect(spoofConfirm.status).toBe(400);

      const deleteMedia = await httpRequest(
        serverPort,
        appHost,
        "DELETE",
        `/api/dashboard/media/${mediaId}`,
        { cookie: mgrCookie },
      );
      expect(deleteMedia.status).toBe(200);

      // 8. Seller B cross-tenant isolation (404 / 403)
      const signUpB = await signUpEmailWithRateLimitRetry(
        "Seller B",
        sellerBEmail,
        "Password#1234",
        "signUpB",
      );
      const sellerBCookie = extractCookies(signUpB.headers["set-cookie"]);
      expect(sellerBCookie.length).toBeGreaterThan(0);
      const provB = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/dashboard/store/provision",
        {
          cookie: sellerBCookie,
          json: {
            slug: `shopb-${suffix}`,
            displayName: "Shop B",
            themePreset: "beauty-soft",
            accentHex: "#BE185D",
            defaultLocale: "bn",
          },
        },
      );
      assertStatus(
        provB,
        201,
        `provB (signUpB=${String(signUpB.status)} body=${signUpB.body})`,
      );
      createdTenantIds.push(
        (JSON.parse(provB.body) as { tenantId: string }).tenantId,
      );

      const crossMutate = await httpRequest(
        serverPort,
        appHost,
        "PATCH",
        `/api/dashboard/products/${prodId}`,
        {
          cookie: sellerBCookie,
          json: { titleEn: "Cross Tenant Hijack" },
        },
      );
      expect(crossMutate.status).toBe(404);

      // 9. Suspended tenant blocks mutations (403) while allowing read GET (200)
      if (migratorDb) {
        await migratorDb
          .update(tenants)
          .set({ status: "suspended" })
          .where(eq(tenants.id, provBodyA.tenantId));
      }

      const suspendedRead = await httpRequest(
        serverPort,
        appHost,
        "GET",
        "/api/dashboard/products",
        { cookie: ownerFreshCookie },
      );
      expect(suspendedRead.status).toBe(200);

      const suspendedMutation = await httpRequest(
        serverPort,
        appHost,
        "POST",
        "/api/dashboard/categories",
        {
          cookie: ownerFreshCookie,
          json: { slug: "blocked-suspended", nameEn: "Blocked" },
        },
      );
      expect(suspendedMutation.status).toBe(403);
    },
    120_000,
  );
});
