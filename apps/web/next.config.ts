import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  serverExternalPackages: ["ioredis", "pg"],
  transpilePackages: ["@haatghor/ui", "@haatghor/shared", "@haatghor/db"],
};

export default nextConfig;
