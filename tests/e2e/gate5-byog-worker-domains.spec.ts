import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { Pool } from "pg";

const SSLCOMMERZ_STUB_URL = "http://127.0.0.1:4020";
const DNS_STUB_HTTP_URL = "http://127.0.0.1:4021";
const DEMO_OWNER_EMAIL = "owner@kalam.demo";
const DEMO_OWNER_PASSWORD = "HaatghorDemo#2026";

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

async function sendLocalHttp(options: {
  port: number;
  host: string;
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ status: number; body: string }> {
  return new Promise((resolveReq, rejectReq) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: options.port,
        path: options.path,
        method: options.method ?? "GET",
        headers: {
          Host: options.host,
          ...(options.headers ?? {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          resolveReq({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", rejectReq);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

test.describe("Gate 5B BYOG SSLCommerz, Worker Reaper & Custom Domains E2E", () => {
  let pool: Pool | undefined;
  let kalamTenantId = "";
  let originalGatewaySnapshot: Record<string, unknown> | null = null;
  let createdDomainHostnames: string[] = [];
  let createdOrderNumbers: string[] = [];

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

    const gwRes = await pool.query<Record<string, unknown>>(
      "SELECT * FROM public.tenant_gateway_configs WHERE tenant_id = $1 AND provider = 'sslcommerz' LIMIT 1",
      [kalamTenantId],
    );
    originalGatewaySnapshot = gwRes.rows[0] ?? null;

    await fetch(`${SSLCOMMERZ_STUB_URL}/_stub/reset`, { method: "POST" });
    await fetch(`${DNS_STUB_HTTP_URL}/_test/reset`, { method: "POST" });
  });

  test.afterEach(async () => {
    await fetch(`${SSLCOMMERZ_STUB_URL}/_stub/reset`, { method: "POST" }).catch(
      () => undefined,
    );
    await fetch(`${DNS_STUB_HTTP_URL}/_test/reset`, { method: "POST" }).catch(
      () => undefined,
    );

    if (pool && kalamTenantId) {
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

      if (createdDomainHostnames.length > 0) {
        await pool.query(
          "DELETE FROM public.domains WHERE tenant_id = $1 AND hostname = ANY($2::text[])",
          [kalamTenantId, createdDomainHostnames],
        );
        createdDomainHostnames = [];
      }
    }
  });

  test.afterAll(async () => {
    try {
      if (pool && kalamTenantId) {
        await pool.query(
          "DELETE FROM public.tenant_gateway_configs WHERE tenant_id = $1 AND provider = 'sslcommerz'",
          [kalamTenantId],
        );
        if (originalGatewaySnapshot) {
          await pool.query(
            `INSERT INTO public.tenant_gateway_configs (
               id, tenant_id, provider, is_sandbox, store_id_ciphertext,
               store_passwd_ciphertext, store_id_last4, store_passwd_last4, is_active
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              originalGatewaySnapshot.id,
              originalGatewaySnapshot.tenant_id,
              originalGatewaySnapshot.provider,
              originalGatewaySnapshot.is_sandbox,
              originalGatewaySnapshot.store_id_ciphertext,
              originalGatewaySnapshot.store_passwd_ciphertext,
              originalGatewaySnapshot.store_id_last4,
              originalGatewaySnapshot.store_passwd_last4,
              originalGatewaySnapshot.is_active,
            ],
          );
        }

        const revalidateSecret =
          process.env.INTERNAL_REVALIDATE_SECRET ??
          "ci-test-revalidate-secret-0123456789";
        await sendLocalHttp({
          port: 3000,
          host: "api.localhost:3000",
          path: "/api/internal/revalidate",
          method: "POST",
          headers: {
            Authorization: `Bearer ${revalidateSecret}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ tenantId: kalamTenantId, scope: "payment" }),
        }).catch(() => undefined);
      }
    } finally {
      await pool?.end().catch(() => undefined);
    }
  });

  test("owner configures SSLCommerz & custom domain, buyer pays via cross-site POST return, worker reaps expired order & late IPN triggers Mark Refunded", async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000);

    await fetch(`${SSLCOMMERZ_STUB_URL}/_stub/reset`, { method: "POST" });
    await fetch(`${DNS_STUB_HTTP_URL}/_test/reset`, { method: "POST" });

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

    // 1. Owner signs into dashboard and configures SSLCommerz + Custom Domain
    await page.goto("http://app.localhost:3000/signin");
    await page.locator("#signin-email").fill(DEMO_OWNER_EMAIL);
    await page.locator("#signin-password").fill(DEMO_OWNER_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL("http://app.localhost:3000/");

    await page.goto("http://app.localhost:3000/settings");
    await page.getByTestId("gateway-store-id-input").fill("kalam_e2e_store_01");
    await page
      .getByTestId("gateway-store-passwd-input")
      .fill("kalam_e2e_passwd_99");
    await page.getByTestId("gateway-sandbox-checkbox").check();
    await page.getByTestId("gateway-active-checkbox").check();
    await page.getByTestId("gateway-save-btn").click();
    await expect(page.getByTestId("gateway-feedback")).toContainText("saved");

    // Verify Custom Domain via UDP DNS stub
    const customDomain = `shop-${String(Date.now())}.kalambrand.example`;
    createdDomainHostnames.push(customDomain);

    await page.getByTestId("domain-hostname-input").fill(customDomain);
    await page.getByTestId("domain-add-btn").click();
    await expect(page.getByTestId(`domain-card-${customDomain}`)).toBeVisible();

    const txtValue = await page
      .getByTestId(`domain-txt-value-${customDomain}`)
      .innerText();
    await fetch(`${DNS_STUB_HTTP_URL}/_test/records`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        txt: { [`_haatghor-verify.${customDomain}`]: [txtValue.trim()] },
        cname: { [customDomain]: "shops.localhost" },
      }),
    });

    await page.getByTestId(`domain-verify-btn-${customDomain}`).click();
    await expect(page.getByTestId(`domain-status-${customDomain}`)).toHaveText(
      "Verified",
    );

    // Verify /api/internal/tls/ask responses (200, 400, 401, 403)
    const tlsSecret =
      process.env.INTERNAL_TLS_ASK_SECRET ??
      "ci-test-tls-ask-secret-0123456789abcdef";
    const tlsOk = await sendLocalHttp({
      port: 3000,
      host: "api.localhost:3000",
      path: `/api/internal/tls/ask?domain=${encodeURIComponent(customDomain)}`,
      headers: { Authorization: `Bearer ${tlsSecret}` },
    });
    expect(tlsOk.status).toBe(200);

    const tlsPort = await sendLocalHttp({
      port: 3000,
      host: "api.localhost:3000",
      path: `/api/internal/tls/ask?domain=${encodeURIComponent(`${customDomain}:3000`)}`,
      headers: { Authorization: `Bearer ${tlsSecret}` },
    });
    expect(tlsPort.status).toBe(400);

    const tlsBadSecret = await sendLocalHttp({
      port: 3000,
      host: "api.localhost:3000",
      path: `/api/internal/tls/ask?domain=${encodeURIComponent(customDomain)}`,
      headers: { Authorization: "Bearer wrong-secret" },
    });
    expect(tlsBadSecret.status).toBe(401);

    const tlsUnverified = await sendLocalHttp({
      port: 3000,
      host: "api.localhost:3000",
      path: "/api/internal/tls/ask?domain=unverified.kalambrand.example",
      headers: { Authorization: `Bearer ${tlsSecret}` },
    });
    expect(tlsUnverified.status).toBe(403);

    // 2. Guest buyer BYOG SSLCommerz checkout -> cross-site POST -> 303 cookie receipt
    const buyerContext = await browser.newContext();
    const buyerPage = await buyerContext.newPage();
    buyerPage.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    buyerPage.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    await buyerPage.goto("http://kalam.localhost:3000/products/handloom-cotton-panjabi");
    await buyerPage.getByTestId("pdp-add-to-cart").click();
    await expect(buyerPage.getByTestId("header-cart-count")).not.toHaveText("0");
    await buyerPage.goto("http://kalam.localhost:3000/checkout");

    const buyerRunTag = String(Date.now()).slice(-8);
    await buyerPage.getByTestId("checkout-name").fill("Nadia Karim");
    await buyerPage.getByTestId("checkout-phone").fill(`017${buyerRunTag}`);
    await buyerPage.getByTestId("checkout-address").fill("House 18, Banani, Dhaka");
    await buyerPage.getByTestId("checkout-payment-sslcommerz").check();
    await buyerPage.getByTestId("checkout-submit").click();

    await expect(buyerPage).toHaveURL(/127\.0\.0\.1:4020\/hosted-pay\//);
    const paidOrderNumber = (
      await buyerPage.getByTestId("sslcommerz-stub-tran-id").innerText()
    ).trim();
    createdOrderNumbers.push(paidOrderNumber);
    await buyerPage.getByTestId("sslcommerz-pay-success").click();

    await expect(buyerPage).toHaveURL(
      new RegExp(`/orders/${paidOrderNumber}\\?payment=success`),
    );
    await expect(buyerPage.getByTestId("receipt-payment-status")).toContainText(
      "Paid (SSLCommerz)",
    );
    const bookmarkHref = await buyerPage
      .getByTestId("receipt-bookmark-link")
      .getAttribute("href");
    expect(bookmarkHref).toContain("?token=");

    // Cookie-less separate request returns 404
    const cookielessRes = await sendLocalHttp({
      port: 3000,
      host: "kalam.localhost:3000",
      path: `/orders/${paidOrderNumber}`,
    });
    expect(cookielessRes.status).toBe(404);

    // 3. Second BYOG order expires -> worker reaps -> Late IPN -> Mark Refunded
    await buyerPage.goto("http://kalam.localhost:3000/products/handloom-cotton-panjabi");
    await buyerPage.getByTestId("pdp-add-to-cart").click();
    await expect(buyerPage.getByTestId("header-cart-count")).not.toHaveText("0");
    await buyerPage.goto("http://kalam.localhost:3000/checkout");

    await buyerPage.getByTestId("checkout-name").fill("Tariq Late");
    await buyerPage.getByTestId("checkout-phone").fill(`018${buyerRunTag}`);
    await buyerPage.getByTestId("checkout-address").fill("Uttara, Dhaka");
    await buyerPage.getByTestId("checkout-payment-sslcommerz").check();
    await buyerPage.getByTestId("checkout-submit").click();

    await expect(buyerPage).toHaveURL(/127\.0\.0\.1:4020\/hosted-pay\//);
    const lateOrderNumber = (
      await buyerPage.getByTestId("sslcommerz-stub-tran-id").innerText()
    ).trim();
    createdOrderNumbers.push(lateOrderNumber);
    const lateAmount = await buyerPage
      .getByTestId("sslcommerz-stub-amount")
      .innerText();
    const lateAmountNum = lateAmount.split(" ")[0] ?? "100.00";

    // Expire reservation in DB so BullMQ Reaper cancels and restocks
    expect(pool).toBeDefined();
    if (pool) {
      await pool.query(
        "UPDATE public.orders SET reservation_expires_at = now() - interval '5 minutes' WHERE order_number = $1",
        [lateOrderNumber],
      );
      const deadline = Date.now() + 20_000;
      let reaped = false;
      while (Date.now() < deadline) {
        const checkRes = await pool.query<{ order_status: string }>(
          "SELECT order_status FROM public.orders WHERE order_number = $1",
          [lateOrderNumber],
        );
        if (checkRes.rows[0]?.order_status === "cancelled") {
          reaped = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      expect(reaped).toBe(true);
    }

    // Register tx and fire Late IPN via stub
    const lateValId = `VAL-LATE-E2E-${String(Date.now())}`;
    await fetch(`${SSLCOMMERZ_STUB_URL}/_stub/register-tx`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        valId: lateValId,
        tranId: lateOrderNumber,
        totalAmount: lateAmountNum,
        storeId: "kalam_e2e_store_01",
        storePasswd: "kalam_e2e_passwd_99",
      }),
    });
    const ipnDispatch = await fetch(`${SSLCOMMERZ_STUB_URL}/_stub/send-ipn`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ipnUrl: `http://api.localhost:3000/api/webhooks/payment/sslcommerz/${kalamTenantId}`,
        storePasswd: "kalam_e2e_passwd_99",
        tranId: lateOrderNumber,
        valId: lateValId,
        amount: lateAmountNum,
        status: "VALID",
      }),
    });
    const ipnResult = (await ipnDispatch.json()) as { ipnStatus: number };
    expect(ipnResult.ipnStatus).toBe(200);

    // Merchant views Late Payment alert and clicks Confirm Refund Issued in SSLCommerz Portal
    await page.goto("http://app.localhost:3000/orders");
    await page.getByTestId("orders-filter-late-payment").check();
    await expect(page.getByTestId(`order-row-${lateOrderNumber}`)).toBeVisible();
    await expect(
      page
        .getByTestId(`order-row-${lateOrderNumber}`)
        .getByTestId("order-late-payment-badge"),
    ).toBeVisible();

    await page
      .getByTestId(`order-row-${lateOrderNumber}`)
      .getByRole("link", { name: lateOrderNumber })
      .click();
    await expect(page.getByTestId("order-detail-late-payment-alert")).toBeVisible();
    await page.getByTestId("action-mark-refunded").click();
    await expect(page.getByTestId("order-detail-payment-status")).toContainText(
      "refunded",
    );
    await expect(page.getByTestId("print-invoice-cod-collect")).toContainText(
      "0",
    );

    await buyerContext.close();
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
