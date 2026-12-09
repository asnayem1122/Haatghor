import { createHash, createHmac, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";

const MAX_CLS = 0.01;
const MAX_INITIAL_JS_BYTES = 256_000; // 250 KiB
const MAX_WARMED_CI_LCP_MS = 2500;
const DEMO_OWNER_EMAIL = "owner@kalam.demo";
const DEMO_OWNER_PASSWORD = "HaatghorDemo#2026";

// Valid 1x1 lossless WebP (26 bytes)
const TINY_VALID_WEBP_BYTES = Buffer.from(
  "UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=",
  "base64",
);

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

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

async function deleteMinioObject(key: string): Promise<void> {
  const endpoint = (process.env.S3_ENDPOINT ?? "http://127.0.0.1:9000").replace(
    /\/+$/,
    "",
  );
  const bucket = process.env.S3_BUCKET ?? "haatghor-media";
  const region = process.env.S3_REGION ?? "us-east-1";
  const accessKey = process.env.S3_ACCESS_KEY ?? "haatghor_minio";
  const secretKey = process.env.S3_SECRET_KEY ?? "haatghor_minio_dev_secret";

  const targetUrl = new URL(`${endpoint}/${bucket}/${key}`);
  const connectHost =
    targetUrl.hostname === "localhost" ? "127.0.0.1" : targetUrl.hostname;
  const connectPort = Number(targetUrl.port || "9000");

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(Buffer.alloc(0));

  const headersToSign: Record<string, string> = {
    host: targetUrl.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  const sortedKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedKeys
    .map((k) => `${k}:${headersToSign[k] ?? ""}\n`)
    .join("");
  const signedHeaders = sortedKeys.join(";");
  const canonicalRequest = [
    "DELETE",
    targetUrl.pathname,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning)
    .update(stringToSign)
    .digest("hex");

  await new Promise<void>((resolveReq) => {
    const req = http.request(
      {
        hostname: connectHost,
        port: connectPort,
        path: targetUrl.pathname,
        method: "DELETE",
        headers: {
          Host: targetUrl.host,
          "x-amz-content-sha256": payloadHash,
          "x-amz-date": amzDate,
          Authorization: `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
        },
      },
      (res) => {
        res.resume();
        resolveReq();
      },
    );
    req.on("error", () => {
      resolveReq();
    });
    req.end();
  });
}

async function sendLocalWebRequest(options: {
  host: string;
  path: string;
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: string;
}): Promise<number> {
  return new Promise((resolveStatus, rejectStatus) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: 3000,
        path: options.path,
        method: options.method ?? "GET",
        headers: {
          Host: options.host,
          ...(options.headers ?? {}),
        },
      },
      (res) => {
        res.resume();
        resolveStatus(res.statusCode ?? 0);
      },
    );
    req.on("error", rejectStatus);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

interface PerfSnapshot {
  cls: number;
  lcpMs: number;
  jsBytes: number;
  jsResources: Array<{ name: string; transferSize: number }>;
}

test.describe("Gate 6 Storefront Performance Budget (DEC-ARCH-06)", () => {
  test.setTimeout(90_000);

  let pool: Pool | undefined;
  let kalamTenantId = "";
  let seededProductSlug = "";
  let seededMediaId = "";
  let seededStorageKey = "";

  test.beforeAll(async ({ browser }) => {
    const repoRoot = resolve(import.meta.dirname, "../..");
    loadEnvFallback(resolve(repoRoot, ".env.local"));
    loadEnvFallback(resolve(repoRoot, ".env"));

    const migratorUrl = toTestDatabaseUrl(
      process.env.TEST_DATABASE_MIGRATOR_URL ??
        process.env.DATABASE_MIGRATOR_URL ??
        "postgresql://haatghor_migrator:haatghor_migrator_dev@localhost:5432/haatghor_test",
      "DATABASE_MIGRATOR_URL",
    );
    pool = new Pool({ connectionString: migratorUrl, max: 3 });

    const tenantRes = await pool.query<{ id: string }>(
      "SELECT id FROM public.tenants WHERE slug = 'kalam' LIMIT 1",
    );
    kalamTenantId = tenantRes.rows[0]?.id ?? "";
    expect(kalamTenantId).toBeTruthy();

    const prodRes = await pool.query<{ id: string; slug: string }>(
      `SELECT id, slug FROM public.products
       WHERE tenant_id = $1 AND status = 'active'
       ORDER BY created_at ASC LIMIT 1`,
      [kalamTenantId],
    );
    const activeProduct = prodRes.rows[0];
    expect(activeProduct).toBeDefined();
    if (!activeProduct) return;
    seededProductSlug = activeProduct.slug;

    // Seed a valid .webp product_media object via presigned upload + direct PG row (media_status = 'optimized')
    const setupCtx = await browser.newContext();
    try {
      const loginPage = await setupCtx.newPage();
      await loginPage.goto("http://app.localhost:3000/signin");
      await loginPage.locator("#signin-email").fill(DEMO_OWNER_EMAIL);
      await loginPage.locator("#signin-password").fill(DEMO_OWNER_PASSWORD);
      await loginPage.getByRole("button", { name: "Sign in" }).click();
      await expect(loginPage).toHaveURL("http://app.localhost:3000/", {
        timeout: 15_000,
      });

      const presignRes = await loginPage.request.post(
        "http://app.localhost:3000/api/dashboard/media/presign",
        {
          data: {
            purpose: "product",
            mimeType: "image/webp",
            byteSize: TINY_VALID_WEBP_BYTES.byteLength,
          },
        },
      );
      expect(presignRes.status()).toBe(200);
      const presignJson = (await presignRes.json()) as {
        uploadUrl: string;
        storageKey: string;
      };
      seededStorageKey = presignJson.storageKey;

      const putRes = await loginPage.request.put(presignJson.uploadUrl, {
        headers: {
          "Content-Type": "image/webp",
          "Content-Length": String(TINY_VALID_WEBP_BYTES.byteLength),
        },
        data: TINY_VALID_WEBP_BYTES,
      });
      expect(putRes.ok()).toBe(true);

      const inserted = await pool.query<{ id: string }>(
        `INSERT INTO public.product_media (id, tenant_id, product_id, storage_key, media_status, alt_text, sort_order)
         VALUES ($1, $2, $3, $4, 'optimized', 'Perf Budget WebP', 0)
         RETURNING id`,
        [randomUUID(), kalamTenantId, activeProduct.id, seededStorageKey],
      );
      seededMediaId = inserted.rows[0]?.id ?? "";
      expect(seededMediaId).toBeTruthy();

      // Revalidate catalog cache and warm Next.js 'use cache' via IPv4 127.0.0.1 BEFORE fresh incognito measurements
      const revSecret =
        process.env.INTERNAL_REVALIDATE_SECRET ??
        "ci-test-revalidate-secret-0123456789";
      const revPayload = JSON.stringify({
        tenantId: kalamTenantId,
        scope: "catalog",
      });
      await sendLocalWebRequest({
        host: "api.localhost:3000",
        path: "/api/internal/revalidate",
        method: "POST",
        headers: {
          Authorization: `Bearer ${revSecret}`,
          "Content-Type": "application/json",
          "Content-Length": String(Buffer.byteLength(revPayload)),
        },
        body: revPayload,
      });

      await sendLocalWebRequest({
        host: "kalam.localhost:3000",
        path: "/",
      });
      await sendLocalWebRequest({
        host: "kalam.localhost:3000",
        path: `/products/${encodeURIComponent(seededProductSlug)}`,
      });
    } finally {
      await setupCtx.close();
    }
  });

  test.afterAll(async () => {
    try {
      if (pool && kalamTenantId && seededMediaId) {
        await pool.query(
          "DELETE FROM public.product_media WHERE tenant_id = $1 AND id = $2",
          [kalamTenantId, seededMediaId],
        );
        const revSecret =
          process.env.INTERNAL_REVALIDATE_SECRET ??
          "ci-test-revalidate-secret-0123456789";
        const revPayload = JSON.stringify({
          tenantId: kalamTenantId,
          scope: "catalog",
        });
        await sendLocalWebRequest({
          host: "api.localhost:3000",
          path: "/api/internal/revalidate",
          method: "POST",
          headers: {
            Authorization: `Bearer ${revSecret}`,
            "Content-Type": "application/json",
            "Content-Length": String(Buffer.byteLength(revPayload)),
          },
          body: revPayload,
        }).catch(() => undefined);
      }
      if (seededStorageKey) {
        await deleteMinioObject(seededStorageKey);
      }
    } finally {
      await pool?.end();
    }
  });

  async function measureRoute(
    browser: import("@playwright/test").Browser,
    url: string,
    expectWebpImage: boolean,
  ): Promise<PerfSnapshot> {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      const consoleErrors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") {
          consoleErrors.push(msg.text());
        }
      });

      await page.addInitScript(() => {
        const w = globalThis as unknown as {
          __hgCls: number;
          __hgLcp: number;
        };
        w.__hgCls = 0;
        w.__hgLcp = 0;

        interface ObserverEntryLike {
          value?: number;
          hadRecentInput?: boolean;
          startTime: number;
        }
        interface ObserverLike {
          observe(opts: { type: string; buffered: boolean }): void;
        }
        type ObserverCtor = new (
          cb: (list: { getEntries(): ObserverEntryLike[] }) => void,
        ) => ObserverLike;
        const PerfObserver = (
          globalThis as unknown as { PerformanceObserver: ObserverCtor }
        ).PerformanceObserver;

        new PerfObserver((list) => {
          for (const entry of list.getEntries()) {
            if (!entry.hadRecentInput && typeof entry.value === "number") {
              w.__hgCls += entry.value;
            }
          }
        }).observe({ type: "layout-shift", buffered: true });

        new PerfObserver((list) => {
          for (const entry of list.getEntries()) {
            w.__hgLcp = Math.max(w.__hgLcp, entry.startTime);
          }
        }).observe({ type: "largest-contentful-paint", buffered: true });
      });

      await page.goto(url, { waitUntil: "networkidle" });
      await page.waitForTimeout(400);

      if (expectWebpImage) {
        const webpImg = page.locator('img[src$=".webp"]').first();
        await expect(webpImg).toBeVisible();
        const isWebp = await webpImg.evaluate((el) => {
          const img = el as unknown as {
            complete: boolean;
            naturalWidth: number;
            currentSrc: string;
          };
          return (
            img.complete &&
            img.naturalWidth > 0 &&
            img.currentSrc.endsWith(".webp")
          );
        });
        expect(isWebp).toBe(true);
      }

      const snapshot = await page.evaluate((): PerfSnapshot => {
        const w = globalThis as unknown as {
          __hgCls: number;
          __hgLcp: number;
        };
        interface ResourceEntryLike {
          name: string;
          transferSize: number;
        }
        const perf = (
          globalThis as unknown as {
            performance: {
              getEntriesByType(t: string): ResourceEntryLike[];
            };
          }
        ).performance;
        const resources = perf
          .getEntriesByType("resource")
          .filter((r) => r.name.includes(".js"))
          .map((r) => ({
            name: r.name,
            transferSize: r.transferSize,
          }));
        const jsBytes = resources.reduce((sum, r) => sum + r.transferSize, 0);
        return {
          cls: w.__hgCls,
          lcpMs: w.__hgLcp,
          jsBytes,
          jsResources: resources,
        };
      });

      expect(consoleErrors).toEqual([]);
      return snapshot;
    } finally {
      await context.close();
    }
  }

  test("enforces CLS <= 0.01, .webp PDP delivery, initial JS <= 250 KiB, and warmed LCP < 2500ms", async ({
    browser,
  }) => {
    const homeStats = await measureRoute(
      browser,
      "http://kalam.localhost:3000/",
      false,
    );
    expect(
      homeStats.cls,
      `Home CLS exceeded budget: ${String(homeStats.cls)}`,
    ).toBeLessThanOrEqual(MAX_CLS);
    expect(
      homeStats.jsBytes,
      `Home JS transfer exceeded 250 KiB (${String(homeStats.jsBytes)} bytes): ${JSON.stringify(homeStats.jsResources)}`,
    ).toBeLessThanOrEqual(MAX_INITIAL_JS_BYTES);
    expect(
      homeStats.lcpMs,
      `Home warmed LCP exceeded 2500ms: ${String(homeStats.lcpMs)}ms`,
    ).toBeLessThan(MAX_WARMED_CI_LCP_MS);

    const pdpStats = await measureRoute(
      browser,
      `http://kalam.localhost:3000/products/${encodeURIComponent(seededProductSlug)}`,
      true,
    );
    expect(
      pdpStats.cls,
      `PDP CLS exceeded budget: ${String(pdpStats.cls)}`,
    ).toBeLessThanOrEqual(MAX_CLS);
    expect(
      pdpStats.jsBytes,
      `PDP JS transfer exceeded 250 KiB (${String(pdpStats.jsBytes)} bytes): ${JSON.stringify(pdpStats.jsResources)}`,
    ).toBeLessThanOrEqual(MAX_INITIAL_JS_BYTES);
    expect(
      pdpStats.lcpMs,
      `PDP warmed LCP exceeded 2500ms: ${String(pdpStats.lcpMs)}ms`,
    ).toBeLessThan(MAX_WARMED_CI_LCP_MS);
  });
});
