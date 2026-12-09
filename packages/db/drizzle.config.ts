import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "drizzle-kit";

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

loadEnvFallback(resolve(process.cwd(), "../../.env.local"));
loadEnvFallback(resolve(process.cwd(), "../../.env"));
loadEnvFallback(resolve(process.cwd(), ".env.local"));
loadEnvFallback(resolve(process.cwd(), ".env"));

const migratorUrl = process.env.DATABASE_MIGRATOR_URL;
const isMigrateCommand = process.argv.some((arg) => arg === "migrate");

if (isMigrateCommand && !migratorUrl) {
  throw new Error(
    "DATABASE_MIGRATOR_URL is required to run Drizzle migrations.",
  );
}

export default defineConfig({
  schema: [
    "./src/schema/tenants.ts",
    "./src/schema/domains.ts",
    "./src/schema/tenant-profiles.ts",
    "./src/schema/auth.ts",
    "./src/schema/delivery-rules.ts",
    "./src/schema/categories.ts",
    "./src/schema/products.ts",
    "./src/schema/product-variants.ts",
    "./src/schema/product-media.ts",
    "./src/schema/volume-bundles.ts",
    "./src/schema/coupons.ts",
    "./src/schema/orders.ts",
    "./src/schema/order-items.ts",
    "./src/schema/tenant-payment-configs.ts",
    "./src/schema/tenant-courier-configs.ts",
    "./src/schema/shipments.ts",
    "./src/schema/order-events.ts",
    "./src/schema/tenant-gateway-configs.ts",
    "./src/schema/outbox-events.ts",
  ],
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: migratorUrl ?? "",
  },
});
