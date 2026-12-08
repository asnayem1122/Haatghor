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

const steadfastApiBaseUrl =
  process.env.STEADFAST_API_BASE_URL ?? "http://127.0.0.1:4010/api/v1";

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
        DATABASE_URL: testDatabaseUrl,
        VALKEY_URL: process.env.VALKEY_URL ?? "redis://127.0.0.1:6379",
        S3_PUBLIC_BASE_URL:
          process.env.S3_PUBLIC_BASE_URL ?? "http://localhost:9000/haatghor-media",
        RECEIPT_TOKEN_SECRET: receiptTokenSecret,
        INTERNAL_REVALIDATE_SECRET:
          process.env.INTERNAL_REVALIDATE_SECRET ??
          "ci-test-revalidate-secret-0123456789",
        COURIER_ENCRYPTION_KEY: courierEncryptionKey,
        STEADFAST_API_BASE_URL: steadfastApiBaseUrl,
      },
    },
  ],
});
