import { getBetterAuthBaseUrl } from "@haatghor/shared";

export interface PlatformOrigins {
  rootDomain: string;
  dashboardOrigin: string;
  protocol: "http:" | "https:";
}

/**
 * Resolves origin URLs for linking cleanly between marketing, dashboard (`app.`),
 * and tenant storefronts (`<slug>.`) in both local dev (`localhost:3000`) and production.
 */
export function getPlatformOrigins(): PlatformOrigins {
  const rootDomain = process.env.ROOT_DOMAIN?.trim() || "localhost:3000";
  const envUrl = process.env.BETTER_AUTH_URL?.trim();

  let protocol: "http:" | "https:" = "http:";
  if (envUrl?.startsWith("https://")) {
    protocol = "https:";
  } else {
    const rootHostname = (rootDomain.split(":")[0] ?? "").toLowerCase();
    if (
      rootHostname &&
      rootHostname !== "localhost" &&
      !rootHostname.endsWith(".localhost") &&
      rootHostname !== "127.0.0.1"
    ) {
      protocol = "https:";
    }
  }

  const dashboardOrigin = getBetterAuthBaseUrl(
    rootDomain,
    envUrl || `${protocol}//app.${rootDomain}`,
  );

  return {
    rootDomain,
    dashboardOrigin,
    protocol,
  };
}

export function buildTenantStorefrontUrl(slug: string): string {
  const { rootDomain, protocol } = getPlatformOrigins();
  return `${protocol}//${slug}.${rootDomain}`;
}
