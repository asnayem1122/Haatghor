import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

function loadRootEnvFileIfUnset(filePath: string): void {
  if (process.env.CI === "true" || !existsSync(filePath)) {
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
    const rawValue = line.slice(separatorIdx + 1).trim();
    const value =
      (rawValue.startsWith('"') && rawValue.endsWith('"')) ||
      (rawValue.startsWith("'") && rawValue.endsWith("'"))
        ? rawValue.slice(1, -1)
        : rawValue;
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadRootEnvFileIfUnset(path.resolve(import.meta.dirname, "../../.env.local"));

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  ...(process.env.NEXT_OUTPUT_STANDALONE === "true"
    ? { output: "standalone" as const }
    : {}),
  outputFileTracingRoot: path.resolve(import.meta.dirname, "../.."),
  images: {
    unoptimized: true,
  },
  serverExternalPackages: ["ioredis", "pg"],
  transpilePackages: [
    "@haatghor/ui",
    "@haatghor/shared",
    "@haatghor/db",
    "@haatghor/storage",
    "@haatghor/courier",
    "@haatghor/payments",
  ],
};

export default nextConfig;
