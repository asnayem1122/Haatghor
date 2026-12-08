import { cacheLife, cacheTag } from "next/cache";
import { getTenantProfileByTenantId, withTenant } from "@haatghor/db";
import { getPublicMediaUrl } from "@haatghor/storage";

export interface CachedTenantProfile {
  id: string;
  tenantId: string;
  displayName: string;
  tagline: string;
  themePreset: string;
  accentHex: string;
  logoKey: string | null;
  logoUrl: string | null;
  defaultLocale: string;
  updatedAt: string;
}

/**
 * Cached tenant storefront profile read model.
 * Takes explicit `tenantId: string` and scopes cache invalidation via `tenant:<id>:profile`.
 */
export async function getTenantProfileCached(
  tenantId: string,
): Promise<CachedTenantProfile | null> {
  "use cache";
  cacheLife("minutes");
  cacheTag(`tenant:${tenantId}:profile`);

  const profile = await withTenant(tenantId, (tx) =>
    getTenantProfileByTenantId(tx, tenantId),
  );

  if (!profile) {
    return null;
  }

  return {
    id: profile.id,
    tenantId: profile.tenantId,
    displayName: profile.displayName,
    tagline: profile.tagline,
    themePreset: profile.themePreset,
    accentHex: profile.accentHex,
    logoKey: profile.logoKey,
    logoUrl: getPublicMediaUrl(profile.logoKey),
    defaultLocale: profile.defaultLocale,
    updatedAt: profile.updatedAt.toISOString(),
  };
}
