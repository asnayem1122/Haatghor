import { createHash, createHmac, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";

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

async function minioSignedRequest(options: {
  method: "PUT" | "DELETE";
  key: string;
  contentType?: string;
  body?: Buffer;
}): Promise<{ ok: boolean; status: number }> {
  const endpoint = (process.env.S3_ENDPOINT ?? "http://127.0.0.1:9000").replace(
    /\/+$/,
    "",
  );
  const bucket = process.env.S3_BUCKET ?? "haatghor-media";
  const region = process.env.S3_REGION ?? "us-east-1";
  const accessKey = process.env.S3_ACCESS_KEY ?? "haatghor_minio";
  const secretKey = process.env.S3_SECRET_KEY ?? "haatghor_minio_dev_secret";

  const targetUrl = new URL(`${endpoint}/${bucket}/${options.key}`);
  const connectHost =
    targetUrl.hostname === "localhost" ? "127.0.0.1" : targetUrl.hostname;
  const connectPort = Number(targetUrl.port || "9000");

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(options.body ?? Buffer.alloc(0));

  const headersToSign: Record<string, string> = {
    host: targetUrl.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (options.contentType) {
    headersToSign["content-type"] = options.contentType;
  }

  const sortedHeaderKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedHeaderKeys
    .map((k) => `${k}:${headersToSign[k] ?? ""}\n`)
    .join("");
  const signedHeaders = sortedHeaderKeys.join(";");
  const canonicalRequest = [
    options.method,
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

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const reqHeaders: Record<string, string> = {
    Host: targetUrl.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    Authorization: authorization,
  };
  if (options.contentType) {
    reqHeaders["Content-Type"] = options.contentType;
  }
  if (options.body) {
    reqHeaders["Content-Length"] = String(options.body.byteLength);
  }

  return new Promise((resolveReq, rejectReq) => {
    const req = http.request(
      {
        hostname: connectHost,
        port: connectPort,
        path: targetUrl.pathname,
        method: options.method,
        headers: reqHeaders,
      },
      (res) => {
        res.resume();
        const status = res.statusCode ?? 0;
        resolveReq({ ok: status >= 200 && status < 300, status });
      },
    );
    req.on("error", rejectReq);
    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}

// 1x1 valid PNG fixture
const TINY_PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=",
  "base64",
);

async function revalidateTenantCatalog(tenantId: string): Promise<void> {
  const secret =
    process.env.INTERNAL_REVALIDATE_SECRET ??
    "ci-test-revalidate-secret-0123456789";
  const payload = JSON.stringify({ tenantId, scope: "catalog" });

  await new Promise<void>((resolveReq, rejectReq) => {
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
        if (res.statusCode === 200) {
          resolveReq();
        } else {
          rejectReq(
            new Error(`Revalidate failed: ${String(res.statusCode ?? 0)}`),
          );
        }
      },
    );
    req.on("error", rejectReq);
    req.write(payload);
    req.end();
  });
}

test.describe("Gate 3B Bilingual Storefront & Guest COD E2E", () => {
  let pool: Pool | undefined;
  let kalamTenantId = "";
  let mediaProductId = "";
  let mediaStorageKey = "";
  const createdOrderNumbers: string[] = [];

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
    pool = new Pool({ connectionString: migratorUrl, max: 2 });

    const kalamRes = await pool.query<{ id: string }>(
      "SELECT id FROM public.tenants WHERE slug = 'kalam' LIMIT 1",
    );
    kalamTenantId = kalamRes.rows[0]?.id ?? "";
    if (!kalamTenantId) {
      throw new Error("Demo tenant 'kalam' must be seeded before E2E tests.");
    }

    const catRes = await pool.query<{ id: string }>(
      "SELECT id FROM public.categories WHERE tenant_id = $1 AND slug = 'panjabi' LIMIT 1",
    [kalamTenantId],
    );
    const categoryId = catRes.rows[0]?.id;
    if (!categoryId) {
      throw new Error("Category 'panjabi' missing for kalam.");
    }

    // Upload a real PNG image to MinIO and attach an isolated active E2E product
    mediaStorageKey = `tenants/${kalamTenantId}/products/${randomUUID()}.png`;
    const putRes = await minioSignedRequest({
      method: "PUT",
      key: mediaStorageKey,
      contentType: "image/png",
      body: TINY_PNG_BYTES,
    });
    if (!putRes.ok) {
      throw new Error(`MinIO PUT failed with status ${String(putRes.status)}`);
    }

    const e2eSlug = `e2e-minio-panjabi-${randomUUID().slice(0, 6)}`;
    const prodInsert = await pool.query<{ id: string }>(
      `INSERT INTO public.products (
         tenant_id, category_id, slug, title_en, title_bn, status
       )
       VALUES ($1, $2, $3, 'MinIO Verified Panjabi', 'মিনিও পাঞ্জাবি', 'active')
       RETURNING id`,
      [kalamTenantId, categoryId, e2eSlug],
    );
    mediaProductId = prodInsert.rows[0]?.id ?? "";

    const varInsert = await pool.query<{ id: string }>(
      `INSERT INTO public.product_variants (
         tenant_id, product_id, sku, title, options_json, price_paisa, stock_qty
       )
       VALUES ($1, $2, $3, 'Terracotta / M', '{"color_hex":"#9A3412"}', 140000, 10)
       RETURNING id`,
      [kalamTenantId, mediaProductId, `E2E-${randomUUID().slice(0, 8)}`],
    );
    const variantId = varInsert.rows[0]?.id ?? "";

    await pool.query(
      `INSERT INTO public.product_media (
         tenant_id, product_id, variant_id, storage_key, alt_text, sort_order
       )
       VALUES ($1, $2, $3, $4, 'MinIO Verified Panjabi', 0)`,
      [kalamTenantId, mediaProductId, variantId, mediaStorageKey],
    );

    await revalidateTenantCatalog(kalamTenantId);
  });

  test.afterAll(async () => {
    try {
      if (pool && createdOrderNumbers.length > 0 && kalamTenantId) {
        await pool.query(
          `DELETE FROM public.orders WHERE tenant_id = $1 AND order_number = ANY($2::text[])`,
          [kalamTenantId, createdOrderNumbers],
        );
        // Restore demo stock/coupon counts modified during E2E
        await pool.query(
          `UPDATE public.product_variants SET stock_qty = 25 WHERE tenant_id = $1 AND sku = 'KLM-PNJ-MID-M'`,
          [kalamTenantId],
        );
        await pool.query(
          `UPDATE public.coupons SET used_count = 0 WHERE tenant_id = $1 AND code = 'EID200'`,
          [kalamTenantId],
        );
      }

      if (pool && mediaProductId && kalamTenantId) {
        await pool.query(
          `DELETE FROM public.products WHERE tenant_id = $1 AND id = $2`,
          [kalamTenantId, mediaProductId],
        );
        await revalidateTenantCatalog(kalamTenantId).catch(() => undefined);
      }

      if (mediaStorageKey) {
        await minioSignedRequest({
          method: "DELETE",
          key: mediaStorageKey,
        }).catch(() => undefined);
      }
    } finally {
      if (pool) {
        await pool.end().catch(() => undefined);
      }
    }
  });

  test("completes theme isolation, EN/BN switch, typo search, PDP bundle, cart, Guest COD checkout, and receipt guard", async ({
    page,
    context,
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

    // 1. Kalam themed home & real MinIO image rendering
    await page.goto("http://kalam.localhost:3000/");
    await expect(page.getByRole("heading", { name: "Kalam Craft" })).toBeVisible();
    const minioImg = page.locator('img[alt="MinIO Verified Panjabi"]');
    await expect(minioImg).toBeVisible();
    await expect(minioImg).toHaveJSProperty("complete", true);
    await expect(minioImg).not.toHaveJSProperty("naturalWidth", 0);

    // 2. Rodela defaults to Bangla and beauty-soft theme
    await page.goto("http://rodela.localhost:3000/");
    await expect(
      page.getByRole("heading", { name: "Rodela Botanicals" }),
    ).toBeVisible();
    await expect(page.locator("[data-theme-preset='beauty-soft']")).toBeVisible();
    await expect(page.getByTestId("header-cart-count")).toHaveText("0");

    // 3. Switch Kalam to Bangla and verify Bengali numerals
    await page.goto("http://kalam.localhost:3000/");
    const panjabiCard = page
      .locator('a[href="/products/handloom-cotton-panjabi"]')
      .last();
    await expect(panjabiCard).toBeVisible();
    await Promise.all([
      page.waitForEvent("load"),
      page.getByRole("button", { name: "বাংলা" }).click(),
    ]);
    await expect(page.locator("[data-theme-preset][lang='bn']")).toBeVisible();
    await expect(panjabiCard).toContainText("৳১,৮৫০");

    // Switch back to EN for predictable catalog assertions, then verify typo search (EN & BN)
    await Promise.all([
      page.waitForEvent("load"),
      page.getByRole("button", { name: "EN" }).click(),
    ]);
    await expect(page.locator("[data-theme-preset][lang='en']")).toBeVisible();
    await expect(panjabiCard).toContainText("৳1,850");

    await page.goto("http://kalam.localhost:3000/catalog?q=panjbi");
    await expect(
      page.getByRole("heading", { name: "Handloom Cotton Panjabi" }),
    ).toBeVisible();

    await page.goto(
      `http://kalam.localhost:3000/catalog?q=${encodeURIComponent("পাঞ্জাবি")}`,
    );
    await expect(
      page.getByRole("heading", { name: "Handloom Cotton Panjabi" }),
    ).toBeVisible();

    // 4. Swatch PDP + live stock + volume bundle tier + add 2 to cart
    await page.goto(
      "http://kalam.localhost:3000/products/handloom-cotton-panjabi",
    );
    await expect(page.getByTestId("pdp-stock-badge")).toHaveText("In Stock");
    await page.getByRole("button", { name: "Ivory Cream / L" }).click();
    await page.getByRole("button", { name: "Midnight Blue / M" }).click();
    await page.getByRole("button", { name: /Buy 2/i }).click();
    await expect(page.getByTestId("pdp-qty-value")).toHaveText("2");
    await page.getByTestId("pdp-add-to-cart").click();
    await expect(page.getByTestId("header-cart-count")).toHaveText("2");

    // Verify Rodela cart isolation remains 0
    const rodelaPage = await context.newPage();
    await rodelaPage.goto("http://rodela.localhost:3000/");
    await expect(rodelaPage.getByTestId("header-cart-count")).toHaveText("0");
    await rodelaPage.close();

    // 5. Cart: zone switch, invalid coupon, valid coupon EID200
    await page.goto("http://kalam.localhost:3000/cart");
    await page.getByTestId("cart-delivery-zone").selectOption("outside_dhaka");
    await page.getByTestId("cart-coupon-input").fill("NOPE99");
    await page.getByTestId("cart-coupon-apply").click();
    await expect(page.getByTestId("cart-coupon-error")).toBeVisible();

    await page.getByTestId("cart-coupon-input").fill("EID200");
    await page.getByTestId("cart-coupon-apply").click();
    await expect(page.getByText(/^EID200:/)).toBeVisible();

    await page.getByTestId("cart-proceed-checkout").click();
    await expect(page).toHaveURL(/\/checkout$/);

    // 6. Guest COD Checkout
    await page.getByTestId("checkout-name").fill("E2E Guest Buyer");
    await page.getByTestId("checkout-phone").fill("+880 1711-223344");
    await page
      .getByTestId("checkout-address")
      .fill("House 12, Road 5, Dhanmondi, Dhaka");
    await page.getByTestId("checkout-submit").click();

    await expect(page).toHaveURL(/\/orders\/HG-\d{6}-[0-9A-HJ-NP-TV-Z]{10}\?token=/);
    const orderNumber = (
      await page.getByTestId("receipt-order-number").innerText()
    ).trim();
    createdOrderNumbers.push(orderNumber);
    await expect(page.getByTestId("receipt-total-paisa")).toBeVisible();

    // Cart cleared after checkout
    await expect(page.getByTestId("header-cart-count")).toHaveText("0");

    // 7. Missing/tampered receipt token returns 404
    const missingTokenRes = await page.request.get(
      `http://kalam.localhost:3000/orders/${orderNumber}`,
    );
    expect(missingTokenRes.status()).toBe(404);
    expect(missingTokenRes.headers()["cache-control"]).toBe("no-store, private");
    expect(missingTokenRes.headers()["referrer-policy"]).toBe("no-referrer");

    const tamperedTokenRes = await page.request.get(
      `http://kalam.localhost:3000/orders/${orderNumber}?token=tampered`,
    );
    expect(tamperedTokenRes.status()).toBe(404);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
