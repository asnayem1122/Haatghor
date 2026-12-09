import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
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
