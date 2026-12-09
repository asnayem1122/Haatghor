import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";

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

const repoRoot = import.meta.dirname;
loadEnvFallback(resolve(repoRoot, ".env.local"));
loadEnvFallback(resolve(repoRoot, ".env"));

const testDatabaseUrl = toTestDatabaseUrl(
  process.env.TEST_DATABASE_URL ??
    process.env.DATABASE_URL ??
    "postgresql://haatghor_app:haatghor_app_dev@localhost:5432/haatghor_test",
  "DATABASE_URL",
);

const receiptTokenSecret =
  process.env.RECEIPT_TOKEN_SECRET ??
  "playwright-test-receipt-token-secret-0123456789";

const courierEncryptionKey =
  process.env.COURIER_ENCRYPTION_KEY ??
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

const paymentEncryptionKey =
  process.env.PAYMENT_ENCRYPTION_KEY ??
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

const steadfastApiBaseUrl =
  process.env.STEADFAST_API_BASE_URL ?? "http://127.0.0.1:4010/api/v1";

const sslcommerzApiBaseUrl =
  process.env.SSLCOMMERZ_API_BASE_URL ?? "http://127.0.0.1:4020";

const internalTlsAskSecret =
  process.env.INTERNAL_TLS_ASK_SECRET ??
  "ci-test-tls-ask-secret-0123456789abcdef";

const internalRevalidateSecret =
  process.env.INTERNAL_REVALIDATE_SECRET ??
  "ci-test-revalidate-secret-0123456789";

const betterAuthUrl =
  process.env.BETTER_AUTH_URL ?? "http://app.localhost:3000";

const s3Endpoint = process.env.S3_ENDPOINT ?? "http://localhost:9000";
const s3Region = process.env.S3_REGION ?? "us-east-1";
const s3Bucket = process.env.S3_BUCKET ?? "haatghor-media";
const s3AccessKey = process.env.S3_ACCESS_KEY ?? "haatghor_minio";
const s3SecretKey = process.env.S3_SECRET_KEY ?? "haatghor_minio_dev_secret";
const s3ForcePathStyle = process.env.S3_FORCE_PATH_STYLE ?? "true";
const s3PublicBaseUrl =
  process.env.S3_PUBLIC_BASE_URL ?? "http://localhost:9000/haatghor-media";

const valkeyUrl = process.env.VALKEY_URL ?? "redis://127.0.0.1:6379";
const valkeyQueueUrl = process.env.VALKEY_QUEUE_URL ?? valkeyUrl;

const chromiumHostResolverArgs = [
  "--host-resolver-rules=MAP *.localhost 127.0.0.1, MAP localhost 127.0.0.1",
];

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://127.0.0.1:3000",
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 720 },
        launchOptions: {
          args: chromiumHostResolverArgs,
        },
      },
    },
    {
      name: "mobile",
      use: {
        ...devices["Pixel 7"],
        viewport: { width: 390, height: 844 },
        launchOptions: {
          args: chromiumHostResolverArgs,
        },
      },
    },
  ],
  webServer: [
    {
      command: "node tests/e2e/steadfast-stub.mjs",
      cwd: repoRoot,
      url: "http://127.0.0.1:4010/health",
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        STEADFAST_STUB_PORT: "4010",
      },
    },
    {
      command: "node tests/e2e/sslcommerz-stub.mjs",
      cwd: repoRoot,
      url: "http://127.0.0.1:4020/health",
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        SSLCOMMERZ_STUB_PORT: "4020",
      },
    },
    {
      command: "node tests/e2e/dns-stub.mjs",
      cwd: repoRoot,
      url: "http://127.0.0.1:4021/health",
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        DNS_STUB_PORT: "5354",
        DNS_STUB_HTTP_PORT: "4021",
      },
    },
    {
      command: "node tests/e2e/notifications-stub.mjs",
      cwd: repoRoot,
      url: "http://127.0.0.1:4030/health",
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        NOTIFICATIONS_STUB_PORT: "4030",
      },
    },
    {
      command: "pnpm --filter @haatghor/worker build && pnpm --filter @haatghor/worker start",
      cwd: repoRoot,
      url: "http://127.0.0.1:3001/readyz",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        NODE_ENV: "production",
        DATABASE_URL: testDatabaseUrl,
        VALKEY_URL: valkeyUrl,
        VALKEY_QUEUE_URL: valkeyQueueUrl,
        PAYMENT_ENCRYPTION_KEY: paymentEncryptionKey,
        SSLCOMMERZ_API_BASE_URL: sslcommerzApiBaseUrl,
        WORKER_HOST: "127.0.0.1",
        WORKER_PORT: "3001",
        WORKER_REAPER_INTERVAL_MS: "2000",
        WORKER_OUTBOX_POLL_INTERVAL_MS: "1000",
        ROOT_DOMAIN: "localhost:3000",
        BETTER_AUTH_URL: betterAuthUrl,
        WEB_INTERNAL_ORIGIN: "http://127.0.0.1:3000",
        INTERNAL_REVALIDATE_SECRET: internalRevalidateSecret,
        SMS_ENABLED: process.env.SMS_ENABLED ?? "true",
        EMAIL_ENABLED: process.env.EMAIL_ENABLED ?? "true",
        SMS_API_BASE_URL:
          process.env.SMS_API_BASE_URL ?? "http://127.0.0.1:4030",
        SMS_API_KEY: process.env.SMS_API_KEY ?? "e2e-sms-api-key",
        SMS_SENDER_ID: process.env.SMS_SENDER_ID ?? "HAATGHOR",
        EMAIL_API_BASE_URL:
          process.env.EMAIL_API_BASE_URL ?? "http://127.0.0.1:4030",
        EMAIL_API_KEY: process.env.EMAIL_API_KEY ?? "e2e-email-api-key",
        EMAIL_FROM:
          process.env.EMAIL_FROM ?? "Haatghor <no-reply@haatghor.com.bd>",
        S3_ENDPOINT: s3Endpoint,
        S3_REGION: s3Region,
        S3_BUCKET: s3Bucket,
        S3_ACCESS_KEY: s3AccessKey,
        S3_SECRET_KEY: s3SecretKey,
        S3_FORCE_PATH_STYLE: s3ForcePathStyle,
        S3_PUBLIC_BASE_URL: s3PublicBaseUrl,
      },
    },
    {
      command: "node node_modules/next/dist/bin/next start -p 3000",
      cwd: resolve(repoRoot, "apps/web"),
      url: "http://127.0.0.1:3000/api/health",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        NODE_ENV: "production",
        HOSTNAME: "localhost",
        PORT: "3000",
        ROOT_DOMAIN: "localhost:3000",
        BETTER_AUTH_URL: betterAuthUrl,
        DATABASE_URL: testDatabaseUrl,
        VALKEY_URL: valkeyUrl,
        S3_ENDPOINT: s3Endpoint,
        S3_REGION: s3Region,
        S3_BUCKET: s3Bucket,
        S3_ACCESS_KEY: s3AccessKey,
        S3_SECRET_KEY: s3SecretKey,
        S3_FORCE_PATH_STYLE: s3ForcePathStyle,
        S3_PUBLIC_BASE_URL: s3PublicBaseUrl,
        RECEIPT_TOKEN_SECRET: receiptTokenSecret,
        INTERNAL_REVALIDATE_SECRET: internalRevalidateSecret,
        INTERNAL_TLS_ASK_SECRET: internalTlsAskSecret,
        COURIER_ENCRYPTION_KEY: courierEncryptionKey,
        PAYMENT_ENCRYPTION_KEY: paymentEncryptionKey,
        STEADFAST_API_BASE_URL: steadfastApiBaseUrl,
        SSLCOMMERZ_API_BASE_URL: sslcommerzApiBaseUrl,
        CUSTOM_DOMAIN_DNS_SERVERS: "127.0.0.1:5354",
        CUSTOM_DOMAIN_CNAME_TARGET: "shops.localhost",
      },
    },
  ],
});
