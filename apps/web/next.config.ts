import path from "node:path";
import type { NextConfig } from "next";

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
