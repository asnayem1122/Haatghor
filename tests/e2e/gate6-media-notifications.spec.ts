import { createHash, createHmac, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";

const NOTIFICATIONS_STUB_URL = "http://127.0.0.1:4030";
const WORKER_BASE_URL = "http://127.0.0.1:3001";
const DEMO_OWNER_EMAIL = "owner@kalam.demo";
const DEMO_OWNER_PASSWORD = "HaatghorDemo#2026";

// Valid 1x1 red RGB PNG (67 bytes)
const TINY_VALID_PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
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

async function revalidateTenantCatalog(tenantId: string): Promise<void> {
  const secret =
    process.env.INTERNAL_REVALIDATE_SECRET ??
    "ci-test-revalidate-secret-0123456789";
  const payload = JSON.stringify({ tenantId, scope: "catalog" });

  await new Promise<void>((resolveReq) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: 3000,
        path: "/api/internal/revalidate",
        method: "POST",
        headers: {
          Host: "api.localhost:3000",
          Authorization: `Bearer ${secret}`,
          "Content-Type": "application/json",
          "Content-Length": String(Buffer.byteLength(payload)),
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
    req.write(payload);
    req.end();
  });
}

test.describe("Gate 6 Media WebP Optimization, Async Notifications & Worker Metrics E2E", () => {
  test.setTimeout(90_000);

  let pool: Pool | undefined;
  let kalamTenantId = "";
  let createdMediaIds: string[] = [];
  let createdStorageKeys: string[] = [];
  let createdOrderNumbers: string[] = [];
  let createdInvitationIds: string[] = [];

  test.beforeAll(async () => {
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

    await fetch(`${NOTIFICATIONS_STUB_URL}/_test/reset`, { method: "POST" });
  });

  test.afterEach(async () => {
    await fetch(`${NOTIFICATIONS_STUB_URL}/_test/reset`, {
      method: "POST",
    }).catch(() => undefined);

    if (!pool || !kalamTenantId) {
      return;
    }

    if (createdMediaIds.length > 0) {
      const existingMedia = await pool.query<{ storage_key: string }>(
        "SELECT storage_key FROM public.product_media WHERE tenant_id = $1 AND id = ANY($2::uuid[])",
        [kalamTenantId, createdMediaIds],
      );
      for (const row of existingMedia.rows) {
        createdStorageKeys.push(row.storage_key);
      }

      await pool.query(
        "DELETE FROM public.product_media WHERE tenant_id = $1 AND id = ANY($2::uuid[])",
        [kalamTenantId, createdMediaIds],
      );
      createdMediaIds = [];
      await revalidateTenantCatalog(kalamTenantId);
    }

    for (const key of new Set(createdStorageKeys)) {
      await deleteMinioObject(key);
    }
    createdStorageKeys = [];

    if (createdOrderNumbers.length > 0) {
      await pool.query(
        `UPDATE public.product_variants pv
         SET stock_qty = pv.stock_qty + agg.total_qty
         FROM (
           SELECT oi.variant_id, SUM(oi.qty)::int AS total_qty
           FROM public.order_items oi
           INNER JOIN public.orders o ON o.id = oi.order_id
           WHERE o.tenant_id = $1
             AND o.order_number = ANY($2::text[])
             AND o.restocked_at IS NULL
           GROUP BY oi.variant_id
         ) agg
         WHERE pv.id = agg.variant_id AND pv.tenant_id = $1`,
        [kalamTenantId, createdOrderNumbers],
      );
      await pool.query(
        `DELETE FROM public.outbox_events
         WHERE tenant_id = $1 AND payload_json::text LIKE ANY($2::text[])`,
        [kalamTenantId, createdOrderNumbers.map((n) => `%${n}%`)],
      );
      await pool.query(
        "DELETE FROM public.orders WHERE tenant_id = $1 AND order_number = ANY($2::text[])",
        [kalamTenantId, createdOrderNumbers],
      );
      createdOrderNumbers = [];
    }

    if (createdInvitationIds.length > 0) {
      await pool.query(
        `DELETE FROM public.outbox_events
         WHERE tenant_id = $1 AND payload_json::text LIKE ANY($2::text[])`,
        [kalamTenantId, createdInvitationIds.map((id) => `%${id}%`)],
      );
      await pool.query(
        "DELETE FROM public.invitation WHERE id = ANY($1::text[])",
        [createdInvitationIds],
      );
      createdInvitationIds = [];
    }
  });

  test.afterAll(async () => {
    await pool?.end();
  });

  test("transcodes uploaded product image to WebP, delivers COD SMS + staff invite email, and exposes /metrics", async ({
    page,
    request,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    // 1. Sign in as merchant owner on app.localhost:3000
    await page.goto("http://app.localhost:3000/signin");
    await page.locator("#signin-email").fill(DEMO_OWNER_EMAIL);
    await page.locator("#signin-password").fill(DEMO_OWNER_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL("http://app.localhost:3000/", {
      timeout: 15_000,
    });

    // Lookup seeded active demo product (handloom-cotton-panjabi)
    const productsRes = await page.request.get(
      "http://app.localhost:3000/api/dashboard/products",
    );
    expect(productsRes.ok()).toBe(true);
    const productsJson = (await productsRes.json()) as {
      products: Array<{ id: string; slug: string; status: string }>;
    };
    const activeProduct =
      productsJson.products.find(
        (p) => p.slug === "handloom-cotton-panjabi" && p.status === "active",
      ) ?? productsJson.products.find((p) => p.status === "active");
    expect(activeProduct).toBeDefined();
    if (!activeProduct) return;

    // 2. Presign + PUT PNG + confirm -> enqueue media.product.optimize
    const presignRes = await page.request.post(
      "http://app.localhost:3000/api/dashboard/media/presign",
      {
        data: {
          purpose: "product",
          mimeType: "image/png",
          byteSize: TINY_VALID_PNG_BYTES.byteLength,
        },
      },
    );
    expect(presignRes.status()).toBe(200);
    const presignJson = (await presignRes.json()) as {
      uploadUrl: string;
      storageKey: string;
    };
    createdStorageKeys.push(presignJson.storageKey);

    const putRes = await request.put(presignJson.uploadUrl, {
      headers: {
        "Content-Type": "image/png",
        "Content-Length": String(TINY_VALID_PNG_BYTES.byteLength),
      },
      data: TINY_VALID_PNG_BYTES,
    });
    expect(putRes.ok()).toBe(true);

    const confirmRes = await page.request.post(
      "http://app.localhost:3000/api/dashboard/media/confirm",
      {
        data: {
          purpose: "product",
          storageKey: presignJson.storageKey,
          expectedMime: "image/png",
          productId: activeProduct.id,
          variantId: null,
          altText: "Gate 6 WebP E2E",
          sortOrder: 0,
        },
      },
    );
    expect(confirmRes.status()).toBe(201);
    const confirmJson = (await confirmRes.json()) as {
      media: { id: string; storageKey: string };
    };
    createdMediaIds.push(confirmJson.media.id);

    // Wait for worker to transcode to .webp
    await expect
      .poll(
        async () => {
          if (!pool) return null;
          const res = await pool.query<{
            media_status: string;
            storage_key: string;
          }>(
            "SELECT media_status, storage_key FROM public.product_media WHERE id = $1",
            [confirmJson.media.id],
          );
          return res.rows[0] ?? null;
        },
        { timeout: 25_000, intervals: [500, 1000] },
      )
      .toMatchObject({
        media_status: "optimized",
        storage_key: expect.stringMatching(/\.webp$/) as unknown as string,
      });

    // Storefront PDP renders optimized .webp image
    await page.goto(
      `http://kalam.localhost:3000/products/${encodeURIComponent(activeProduct.slug)}`,
    );
    const webpImg = page.locator('img[src$=".webp"]').first();
    await expect(webpImg).toBeVisible({ timeout: 15_000 });
    const imgLoaded = await webpImg.evaluate((el) => {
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
    expect(imgLoaded).toBe(true);

    // 3. Wait for live stock hydration before Guest COD checkout
    await expect(page.getByTestId("pdp-stock-badge")).toHaveText(
      /In Stock|Only/i,
      { timeout: 15_000 },
    );
    await page.getByTestId("pdp-add-to-cart").click();
    await expect(page.getByTestId("header-cart-count")).toHaveText("1");
    await page.getByTestId("header-cart-link").click();
    await page.getByTestId("cart-proceed-checkout").click();
    await page.getByTestId("checkout-name").fill("Gate 6 Buyer");
    await page.getByTestId("checkout-phone").fill("01711889900");
    await page.getByTestId("checkout-address").fill("House 10, Banani, Dhaka");
    await page.getByTestId("checkout-payment-cod").check();
    await page.getByTestId("checkout-submit").click();
    await page.waitForURL(/\/orders\/HG-.*\?token=/, { timeout: 15_000 });

    const orderNumber = await page
      .getByTestId("receipt-order-number")
      .textContent();
    if (orderNumber) {
      createdOrderNumbers.push(orderNumber.trim());
    }

    await expect
      .poll(
        async () => {
          const stubRes = await fetch(`${NOTIFICATIONS_STUB_URL}/_test/messages`);
          const data = (await stubRes.json()) as {
            sms: Array<{ body: { msisdn: string; sms: string; csms_id: string } }>;
          };
          return data.sms.find(
            (m) =>
              m.body.msisdn === "8801711889900" &&
              orderNumber !== null &&
              m.body.sms.includes(orderNumber.trim()),
          );
        },
        { timeout: 20_000, intervals: [500, 1000] },
      )
      .toBeDefined();

    // 4. Staff invitation returns 201 inviteUrl and dispatches Resend email via outbox
    const inviteEmailAddress = `e2e-staff-${randomUUID().slice(0, 8)}@kalam.test`;
    const staffRes = await page.request.post(
      "http://app.localhost:3000/api/dashboard/staff",
      {
        data: {
          email: inviteEmailAddress,
          role: "manager",
        },
      },
    );
    expect(staffRes.status()).toBe(201);
    const staffJson = (await staffRes.json()) as {
      invitationId: string;
      inviteUrl: string;
    };
    createdInvitationIds.push(staffJson.invitationId);
    expect(staffJson.inviteUrl).toContain(`/invite/${staffJson.invitationId}`);

    await expect
      .poll(
        async () => {
          const stubRes = await fetch(`${NOTIFICATIONS_STUB_URL}/_test/messages`);
          const data = (await stubRes.json()) as {
            email: Array<{ body: { to: string[]; html: string; text: string } }>;
          };
          return data.email.find(
            (m) =>
              m.body.to.includes(inviteEmailAddress) &&
              m.body.text.includes(`/invite/${staffJson.invitationId}`),
          );
        },
        { timeout: 20_000, intervals: [500, 1000] },
      )
      .toBeDefined();

    // 5. Worker Prometheus /metrics endpoint
    const metricsRes = await fetch(`${WORKER_BASE_URL}/metrics`);
    expect(metricsRes.status).toBe(200);
    const metricsBody = await metricsRes.text();
    expect(metricsBody).toContain("haatghor_bullmq_jobs");
    expect(metricsBody).toContain("haatghor_outbox_processed_total");
    expect(metricsBody).toContain("haatghor_media_transcode_total");

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
