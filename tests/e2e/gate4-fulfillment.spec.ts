import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { resolve } from "node:path";
import { expect, request as playwrightRequest, test } from "@playwright/test";
import { Pool } from "pg";

const STUB_BASE_URL = "http://127.0.0.1:4010";
const WEBHOOK_SECRET = "e2e-steadfast-webhook-secret-2026";
const DEMO_OWNER_EMAIL = "owner@kalam.demo";
const DEMO_OWNER_PASSWORD = "HaatghorDemo#2026";
const ZERO_COUPON_CODE = "E2EFREE100";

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

async function sendApiPost(options: {
  port: number;
  host: string;
  path: string;
  headers?: Record<string, string>;
  body: unknown;
}): Promise<{ status: number; body: string }> {
  const payload = JSON.stringify(options.body);
  return new Promise((resolveReq, rejectReq) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: options.port,
        path: options.path,
        method: "POST",
        headers: {
          Host: options.host,
          "Content-Type": "application/json",
          "Content-Length": String(Buffer.byteLength(payload)),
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
    req.write(payload);
    req.end();
  });
}

async function revalidateTenantScope(
  tenantId: string,
  scope: "profile" | "catalog" | "delivery" | "payment",
): Promise<void> {
  const secret =
    process.env.INTERNAL_REVALIDATE_SECRET ??
    "ci-test-revalidate-secret-0123456789";
  await sendApiPost({
    port: 3000,
    host: "api.localhost:3000",
    path: "/api/internal/revalidate",
    headers: { Authorization: `Bearer ${secret}` },
    body: { tenantId, scope },
  });
}

async function signUpAndAcceptInvite(options: {
  email: string;
  password: string;
  name: string;
  invitationId: string;
}): Promise<Awaited<ReturnType<typeof playwrightRequest.newContext>>> {
  const ctx = await playwrightRequest.newContext({
    baseURL: "http://127.0.0.1:3000",
    extraHTTPHeaders: {
      Host: "app.localhost:3000",
      Origin: "http://app.localhost:3000",
    },
  });

  let signUpRes = await ctx.post("/api/auth/sign-up/email", {
    data: {
      email: options.email,
      password: options.password,
      name: options.name,
    },
  });
  if (signUpRes.status() === 429) {
    const retryAfter = Number(signUpRes.headers()["retry-after"] ?? "11");
    await new Promise((r) => setTimeout(r, retryAfter * 1000 + 250));
    signUpRes = await ctx.post("/api/auth/sign-up/email", {
      data: {
        email: options.email,
        password: options.password,
        name: options.name,
      },
    });
  }
  expect(signUpRes.ok()).toBe(true);

  const acceptRes = await ctx.post("/api/auth/organization/accept-invitation", {
    data: { invitationId: options.invitationId },
  });
  expect(acceptRes.ok()).toBe(true);

  const orgsRes = await ctx.get("/api/auth/organization/list");
  if (orgsRes.ok()) {
    const orgs = (await orgsRes.json()) as Array<{ id: string }>;
    if (orgs[0]?.id) {
      await ctx.post("/api/auth/organization/set-active", {
        data: { organizationId: orgs[0].id },
      });
    }
  }

  return ctx;
}

test.describe("Gate 4B Manual MFS, Merchant Fulfillment, Print & Steadfast E2E", () => {
  let pool: Pool | undefined;
  let kalamTenantId = "";
  let kalamVariantId = "";
  let originalCourierSnapshot: Record<string, unknown> | null = null;
  const createdOrderNumbers: string[] = [];
  const createdUserEmails: string[] = [];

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

    const varRes = await pool.query<{ id: string }>(
      `SELECT id FROM public.product_variants
       WHERE tenant_id = $1 AND sku = 'KLM-PNJ-MID-M'
       LIMIT 1`,
      [kalamTenantId],
    );
    kalamVariantId = varRes.rows[0]?.id ?? "";
    if (!kalamVariantId) {
      throw new Error("Demo variant KLM-PNJ-MID-M missing.");
    }

    const existingCourier = await pool.query<Record<string, unknown>>(
      `SELECT * FROM public.tenant_courier_configs
       WHERE tenant_id = $1 AND provider = 'steadfast'
       LIMIT 1`,
      [kalamTenantId],
    );
    originalCourierSnapshot = existingCourier.rows[0] ?? null;

    await pool.query(
      `UPDATE public.delivery_rules
       SET free_shipping_threshold_paisa = 0, updated_at = now()
       WHERE tenant_id = $1 AND zone = 'sub_dhaka'`,
      [kalamTenantId],
    );
    await revalidateTenantScope(kalamTenantId, "delivery");

    await pool.query(
      `INSERT INTO public.coupons (
         tenant_id, code, discount_type, discount_value,
         max_discount_paisa, min_order_paisa, is_active
       )
       VALUES ($1, $2, 'percent_bps', 10000, NULL, 0, true)
       ON CONFLICT (tenant_id, code) DO UPDATE
         SET discount_type = 'percent_bps',
             discount_value = 10000,
             max_discount_paisa = NULL,
             min_order_paisa = 0,
             used_count = 0,
             is_active = true,
             updated_at = now()`,
      [kalamTenantId, ZERO_COUPON_CODE],
    );
  });

  test.afterEach(async () => {
    await sendApiPost({
      port: 4010,
      host: "127.0.0.1:4010",
      path: "/_test/reset",
      body: {},
    }).catch(() => undefined);
  });

  test.afterAll(async () => {
    try {
      if (pool && kalamTenantId) {
        if (createdOrderNumbers.length > 0) {
          await pool.query(
            `DELETE FROM public.orders
             WHERE tenant_id = $1 AND order_number = ANY($2::text[])`,
            [kalamTenantId, createdOrderNumbers],
          );
        }

        await pool.query(
          `UPDATE public.product_variants
           SET stock_qty = 25
           WHERE tenant_id = $1 AND sku = 'KLM-PNJ-MID-M'`,
          [kalamTenantId],
        );

        await pool.query(
          `UPDATE public.coupons
           SET used_count = 0
           WHERE tenant_id = $1 AND code = 'EID200'`,
          [kalamTenantId],
        );

        await pool.query(
          `UPDATE public.delivery_rules
           SET free_shipping_threshold_paisa = 350000, updated_at = now()
           WHERE tenant_id = $1 AND zone = 'sub_dhaka'`,
          [kalamTenantId],
        );
        await revalidateTenantScope(kalamTenantId, "delivery").catch(
          () => undefined,
        );

        await pool.query(
          `DELETE FROM public.coupons WHERE tenant_id = $1 AND code = $2`,
          [kalamTenantId, ZERO_COUPON_CODE],
        );

        await pool.query(
          `UPDATE public.tenant_profiles
           SET support_phone = NULL, store_address = '', updated_at = now()
           WHERE tenant_id = $1`,
          [kalamTenantId],
        );

        await pool.query(
          `DELETE FROM public.tenant_courier_configs
           WHERE tenant_id = $1 AND provider = 'steadfast'`,
          [kalamTenantId],
        );
        if (originalCourierSnapshot) {
          await pool.query(
            `INSERT INTO public.tenant_courier_configs (
               id, tenant_id, provider, api_key_ciphertext, secret_key_ciphertext,
               api_key_last4, secret_key_last4, webhook_secret_hash, webhook_secret_last4,
               is_active
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              originalCourierSnapshot.id,
              originalCourierSnapshot.tenant_id,
              originalCourierSnapshot.provider,
              originalCourierSnapshot.api_key_ciphertext,
              originalCourierSnapshot.secret_key_ciphertext,
              originalCourierSnapshot.api_key_last4,
              originalCourierSnapshot.secret_key_last4,
              originalCourierSnapshot.webhook_secret_hash,
              originalCourierSnapshot.webhook_secret_last4,
              originalCourierSnapshot.is_active,
            ],
          );
        }

        if (createdUserEmails.length > 0) {
          await pool.query(
            `DELETE FROM public.invitation WHERE email = ANY($1::text[])`,
            [createdUserEmails],
          );
          await pool.query(
            `DELETE FROM public."user" WHERE email = ANY($1::text[])`,
            [createdUserEmails],
          );
        }
      }
    } finally {
      if (pool) {
        await pool.end().catch(() => undefined);
      }
    }
  });

  test("executes owner config, RBAC guards, Manual MFS & COD checkouts, reject/restock, pack/print, Steadfast dispatch, webhooks, and mark paid", async ({
    page,
    context,
  }) => {
    test.setTimeout(90_000);
    const suffix = randomUUID().replace(/-/g, "").slice(0, 8);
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

    await sendApiPost({
      port: 4010,
      host: "127.0.0.1:4010",
      path: "/_test/reset",
      body: {},
    });

    // 1. Owner signs in via /signin UI and configures Store info, MFS wallet, and Steadfast credentials.
    await page.goto("http://app.localhost:3000/signin");
    await page.locator("#signin-email").fill(DEMO_OWNER_EMAIL);
    await page.locator("#signin-password").fill(DEMO_OWNER_PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL("http://app.localhost:3000/");

    await page.goto("http://app.localhost:3000/settings");
    await page.getByTestId("settings-support-phone").fill("01711000999");
    await page
      .getByTestId("settings-store-address")
      .fill("House 22, Road 11, Banani, Dhaka");
    await page.getByTestId("settings-save-profile").click();
    await expect(page.getByText("Store settings updated.")).toBeVisible();

    await page.getByTestId("payment-active-bkash").check();
    await page.getByTestId("payment-account-bkash").fill("01711000101");
    await page.getByTestId("payment-save-bkash").click();
    await expect(page.getByTestId("payment-feedback-bkash")).toContainText(
      "saved",
    );

    const steadfastApiKey = `steadfast-key-${suffix}`;
    const steadfastSecret = `steadfast-sec-${suffix}`;
    await page.getByTestId("courier-api-key-input").fill(steadfastApiKey);
    await page.getByTestId("courier-secret-key-input").fill(steadfastSecret);
    await page
      .getByTestId("courier-webhook-secret-input")
      .fill(WEBHOOK_SECRET);
    await page.getByTestId("courier-active-checkbox").check();
    await page.getByTestId("courier-save-btn").click();
    await expect(page.getByTestId("courier-feedback")).toContainText("saved");

    await page.reload();
    await expect(page.getByTestId("courier-config-badge")).toContainText(
      "Configured · Active",
    );
    const settingsHtml = await page.content();
    expect(settingsHtml).not.toContain(steadfastApiKey);
    expect(settingsHtml).not.toContain(steadfastSecret);
    expect(settingsHtml).not.toContain(WEBHOOK_SECRET);

    // 2. Owner invites temporary manager & packer and enforces API RBAC matrix.
    const managerEmail = `mgr-${suffix}@example.com`;
    const packerEmail = `pkr-${suffix}@example.com`;
    const staffPassword = `HaatghorStaff#${suffix}`;
    createdUserEmails.push(managerEmail, packerEmail);

    const mgrInviteData = await page.evaluate(
      async ({ email, role }) => {
        const res = await fetch("/api/dashboard/staff", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, role }),
        });
        return {
          status: res.status,
          data: (await res.json()) as { invitationId?: string },
        };
      },
      { email: managerEmail, role: "manager" },
    );
    expect(mgrInviteData.status).toBe(201);
    const mgrInvitationId = mgrInviteData.data.invitationId ?? "";
    expect(mgrInvitationId).not.toBe("");

    const pkrInviteData = await page.evaluate(
      async ({ email, role }) => {
        const res = await fetch("/api/dashboard/staff", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, role }),
        });
        return {
          status: res.status,
          data: (await res.json()) as { invitationId?: string },
        };
      },
      { email: packerEmail, role: "packer" },
    );
    expect(pkrInviteData.status).toBe(201);
    const pkrInvitationId = pkrInviteData.data.invitationId ?? "";
    expect(pkrInvitationId).not.toBe("");

    const managerApi = await signUpAndAcceptInvite({
      email: managerEmail,
      password: staffPassword,
      name: "E2E Manager",
      invitationId: mgrInvitationId,
    });
    const packerApi = await signUpAndAcceptInvite({
      email: packerEmail,
      password: staffPassword,
      name: "E2E Packer",
      invitationId: pkrInvitationId,
    });

    try {
      expect((await managerApi.get("/api/dashboard/settings/courier")).status()).toBe(200);
      expect(
        (
          await managerApi.put("/api/dashboard/settings/payments", {
            data: {
              provider: "bkash",
              accountNumber: "01711000101",
              accountType: "personal",
              isActive: true,
            },
          })
        ).status(),
      ).toBe(403);
      expect(
        (
          await managerApi.put("/api/dashboard/settings/courier", {
            data: { provider: "steadfast", isActive: true },
          })
        ).status(),
      ).toBe(403);

      expect((await packerApi.get("/api/dashboard/settings/payments")).status()).toBe(403);
      expect((await packerApi.get("/api/dashboard/settings/courier")).status()).toBe(403);

      // Verify packer settings UI shows restricted notice cleanly.
      await context.clearCookies();
      await page.goto("http://app.localhost:3000/signin");
      await page.locator("#signin-email").fill(packerEmail);
      await page.locator("#signin-password").fill(staffPassword);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page).toHaveURL("http://app.localhost:3000/");
      await page.goto("http://app.localhost:3000/settings");
      await expect(
        page.getByTestId("settings-packer-restricted"),
      ).toBeVisible();

      // 3. Buyer checks ৳0 MFS disabled + places O1 (MFS), O2 (MFS), O3 (COD) on kalam storefront.
      await page.goto(
        "http://kalam.localhost:3000/products/handloom-cotton-panjabi",
      );
      await page.getByRole("button", { name: "Midnight Blue / M" }).click();
      await page.getByRole("button", { name: /Buy 2/i }).click();
      await page.getByTestId("pdp-add-to-cart").click();
      await expect(page.getByTestId("header-cart-count")).toHaveText("2");

      // Check ৳0 MFS disabled via 100% coupon + sub_dhaka free_shipping_threshold_paisa = 0.
      await page.goto("http://kalam.localhost:3000/cart");
      await page.getByTestId("cart-delivery-zone").selectOption("sub_dhaka");
      await page.getByTestId("cart-coupon-input").fill(ZERO_COUPON_CODE);
      await page.getByTestId("cart-coupon-apply").click();
      await expect(
        page.getByText(new RegExp(`^${ZERO_COUPON_CODE}:`)),
      ).toBeVisible();
      await page.getByTestId("cart-proceed-checkout").click();
      await expect(page).toHaveURL(/\/checkout$/);
      await expect(
        page.getByTestId("checkout-mfs-zero-disabled"),
      ).toBeVisible();
      await expect(page.getByTestId("checkout-payment-mfs")).toBeDisabled();

      const zeroMfsRes = await page.evaluate(
        async (payload) => {
          const res = await fetch("/api/storefront/checkout/mfs", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          return {
            status: res.status,
            data: (await res.json()) as { code?: string },
          };
        },
        {
          lines: [{ variantId: kalamVariantId, qty: 2 }],
          deliveryZone: "sub_dhaka",
          couponCode: ZERO_COUPON_CODE,
          idempotencyKey: randomUUID(),
          customerName: "Zero Total MFS",
          customerPhone: "01711998877",
          deliveryAddress: "Banani Road 1, Dhaka",
          mfsProvider: "bkash",
          mfsSenderPhone: "01711998877",
          mfsTrxId: `ZERO${suffix.toUpperCase()}1`,
        },
      );
      expect(zeroMfsRes.status).toBe(422);
      expect(zeroMfsRes.data.code).toBe("ZERO_TOTAL_MFS_FORBIDDEN");

      // Remove 100% coupon so O1 is payable.
      await page.locator("#checkout-coupon").fill("");
      await expect(page.getByTestId("checkout-payment-mfs")).toBeEnabled();
      await page.getByTestId("checkout-payment-mfs").click();
      await expect(page.getByTestId("checkout-mfs-panel")).toBeVisible();

      const trx1 = `MFS1${suffix.toUpperCase()}`;
      await page.getByTestId("checkout-name").fill("E2E MFS Reject Buyer");
      await page.getByTestId("checkout-phone").fill("01711445501");
      await page
        .getByTestId("checkout-address")
        .fill("House 5, Road 2, Banani, Dhaka");
      await page.getByTestId("checkout-mfs-sender-phone").fill("01711445501");
      await page.getByTestId("checkout-mfs-trx-id").fill(trx1);
      await page.getByTestId("checkout-submit").click();
      await expect(page).toHaveURL(/\/orders\/HG-.*\?token=/);
      const o1OrderNumber = (
        await page.getByTestId("receipt-order-number").innerText()
      ).trim();
      createdOrderNumbers.push(o1OrderNumber);
      await expect(page.getByTestId("receipt-mfs-summary")).toBeVisible();

      // Place O2 (MFS) via storefront UI.
      await page.goto(
        "http://kalam.localhost:3000/products/handloom-cotton-panjabi",
      );
      await page.getByRole("button", { name: "Midnight Blue / M" }).click();
      await page.getByTestId("pdp-add-to-cart").click();
      await expect(page.getByTestId("header-cart-count")).toHaveText("1");
      await page.goto("http://kalam.localhost:3000/checkout");
      await expect(page.getByTestId("checkout-payment-mfs")).toBeEnabled();
      await page.getByTestId("checkout-payment-mfs").click();
      const trx2 = `MFS2${suffix.toUpperCase()}`;
      await page.getByTestId("checkout-name").fill("E2E MFS Full Buyer");
      await page.getByTestId("checkout-phone").fill("01711445502");
      await page
        .getByTestId("checkout-address")
        .fill("House 8, Road 4, Gulshan, Dhaka");
      await page.getByTestId("checkout-mfs-sender-phone").fill("01711445502");
      await page.getByTestId("checkout-mfs-trx-id").fill(trx2);
      await page.getByTestId("checkout-submit").click();
      await expect(page).toHaveURL(/\/orders\/HG-.*\?token=/);
      const o2ReceiptUrl = page.url();
      const o2OrderNumber = (
        await page.getByTestId("receipt-order-number").innerText()
      ).trim();
      createdOrderNumbers.push(o2OrderNumber);

      // Place O3 (COD default) via storefront UI.
      await page.goto(
        "http://kalam.localhost:3000/products/handloom-cotton-panjabi",
      );
      await page.getByRole("button", { name: "Midnight Blue / M" }).click();
      await page.getByTestId("pdp-add-to-cart").click();
      await expect(page.getByTestId("header-cart-count")).toHaveText("1");
      await page.goto("http://kalam.localhost:3000/checkout");
      await expect(page.getByTestId("checkout-payment-cod")).toBeChecked();
      await page.getByTestId("checkout-name").fill("E2E COD Buyer");
      await page.getByTestId("checkout-phone").fill("01711445503");
      await page
        .getByTestId("checkout-address")
        .fill("House 9, Road 7, Uttara, Dhaka");
      await page.getByTestId("checkout-submit").click();
      await expect(page).toHaveURL(/\/orders\/HG-.*\?token=/);
      const o3OrderNumber = (
        await page.getByTestId("receipt-order-number").innerText()
      ).trim();
      createdOrderNumbers.push(o3OrderNumber);

      // Look up UUIDs for O1, O2, O3 via manager API.
      const listRes = await managerApi.get("/api/dashboard/orders?limit=100");
      expect(listRes.status()).toBe(200);
      const listed = (await listRes.json()) as {
        items: Array<{ order: { id: string; orderNumber: string } }>;
      };
      const idByNumber = new Map(
        listed.items.map((entry) => [entry.order.orderNumber, entry.order.id]),
      );
      const o1Id = idByNumber.get(o1OrderNumber) ?? "";
      const o2Id = idByNumber.get(o2OrderNumber) ?? "";
      const o3Id = idByNumber.get(o3OrderNumber) ?? "";
      expect(o1Id).not.toBe("");
      expect(o2Id).not.toBe("");
      expect(o3Id).not.toBe("");

      // Verify packer RBAC rejection on non-pack transitions.
      const packerRejectAttempt = await packerApi.post(
        `/api/dashboard/orders/${o1Id}/transition`,
        { data: { action: "reject_mfs" } },
      );
      expect(packerRejectAttempt.status()).toBe(403);

      // 4. Manager handles O1 Reject & Restock + O2 Verify MFS via dashboard UI.
      await context.clearCookies();
      await page.goto("http://app.localhost:3000/signin");
      await page.locator("#signin-email").fill(managerEmail);
      await page.locator("#signin-password").fill(staffPassword);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page).toHaveURL("http://app.localhost:3000/");

      await page.goto(`http://app.localhost:3000/orders/${o1Id}`);
      await page.getByTestId("order-action-reason").fill("TrxID mismatch");
      await page.getByTestId("action-reject-mfs").click();
      await expect(page.getByTestId("order-detail-status")).toContainText(
        "cancelled",
      );
      await expect(
        page.getByTestId("order-detail-payment-status"),
      ).toContainText("rejected");
      await expect(
        page.getByTestId("order-detail-restocked-badge"),
      ).toBeVisible();

      await page.goto(`http://app.localhost:3000/orders/${o2Id}`);
      await page.getByTestId("action-verify-mfs").click();
      await expect(page.getByTestId("order-detail-status")).toContainText(
        "confirmed",
      );
      await expect(
        page.getByTestId("order-detail-payment-status"),
      ).toContainText("paid");

      // 5. Packer packs O2 via UI and verifies chrome-free @media print invoice.
      await context.clearCookies();
      await page.goto("http://app.localhost:3000/signin");
      await page.locator("#signin-email").fill(packerEmail);
      await page.locator("#signin-password").fill(staffPassword);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page).toHaveURL("http://app.localhost:3000/");

      await page.goto(`http://app.localhost:3000/orders/${o2Id}`);
      await page.getByTestId("action-pack").click();
      await expect(page.getByTestId("order-detail-status")).toContainText(
        "packed",
      );

      await page.emulateMedia({ media: "print" });
      await expect(page.getByTestId("order-print-invoice")).toBeVisible();
      await expect(page.locator("aside")).not.toBeVisible();
      await expect(page.getByTestId("order-print-invoice")).toContainText(
        "Kalam Craft",
      );
      await expect(page.getByTestId("order-print-invoice")).toContainText(
        "01711000999",
      );
      await expect(page.getByTestId("order-print-invoice")).toContainText(
        o2OrderNumber,
      );
      await page.emulateMedia({ media: "screen" });

      // 6. Manager dispatches O2 -> webhook 'returned' -> Confirm Return & Restock, and completes COD O3 lifecycle.
      await context.clearCookies();
      await page.goto("http://app.localhost:3000/signin");
      await page.locator("#signin-email").fill(managerEmail);
      await page.locator("#signin-password").fill(staffPassword);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page).toHaveURL("http://app.localhost:3000/");

      await page.goto(`http://app.localhost:3000/orders/${o2Id}`);
      await page.getByTestId("action-dispatch").click();
      await expect(page.getByTestId("shipment-tracking-code")).toContainText(
        "SF-",
      );
      await expect(page.getByTestId("order-detail-status")).toContainText(
        "shipped",
      );

      // Verify buyer receipt reflects live tracking code dynamically.
      await page.goto(o2ReceiptUrl);
      await expect(page.getByTestId("receipt-tracking-code")).toContainText(
        "SF-",
      );

      // Trigger authenticated Steadfast webhook: returned on O2.
      const returnWebhook = await sendApiPost({
        port: 3000,
        host: "api.localhost:3000",
        path: `/api/webhooks/courier/steadfast/${kalamTenantId}`,
        headers: { Authorization: `Bearer ${WEBHOOK_SECRET}` },
        body: { invoice: o2OrderNumber, status: "returned" },
      });
      expect(returnWebhook.status).toBe(200);

      await page.goto(`http://app.localhost:3000/orders/${o2Id}`);
      await expect(page.getByTestId("order-detail-status")).toContainText(
        "returned",
      );
      await page.getByTestId("action-confirm-return").click();
      await expect(
        page.getByTestId("order-detail-restocked-badge"),
      ).toBeVisible();

      // Complete O3 (COD): Confirm -> Pack -> Dispatch -> webhook delivered -> Mark COD Paid.
      await page.goto(`http://app.localhost:3000/orders/${o3Id}`);
      await page.getByTestId("action-confirm-cod").click();
      await expect(page.getByTestId("order-detail-status")).toContainText(
        "confirmed",
      );
      await page.getByTestId("action-pack").click();
      await expect(page.getByTestId("order-detail-status")).toContainText(
        "packed",
      );
      await page.getByTestId("action-dispatch").click();
      await expect(page.getByTestId("shipment-tracking-code")).toContainText(
        "SF-",
      );

      const deliveredWebhook = await sendApiPost({
        port: 3000,
        host: "api.localhost:3000",
        path: `/api/webhooks/courier/steadfast/${kalamTenantId}`,
        headers: { Authorization: `Bearer ${WEBHOOK_SECRET}` },
        body: { invoice: o3OrderNumber, status: "delivered" },
      });
      expect(deliveredWebhook.status).toBe(200);

      await page.goto(`http://app.localhost:3000/orders/${o3Id}`);
      await expect(page.getByTestId("order-detail-status")).toContainText(
        "delivered",
      );
      await page.getByTestId("action-mark-cod-paid").click();
      await expect(
        page.getByTestId("order-detail-payment-status"),
      ).toContainText("paid");

      expect(STUB_BASE_URL).toContain("4010");
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await managerApi.dispose();
      await packerApi.dispose();
    }
  });
});
