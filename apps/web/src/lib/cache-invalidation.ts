import { revalidateTag } from "next/cache";

export type TenantCacheScope = "profile" | "catalog" | "delivery" | "payment";

/**
 * Invalidates Next.js `'use cache'` entries for a single tenant and scope(s).
 * Intentionally decoupled from `invalidateHostCache()`, which is only needed
 * when host routing state (`slug`, custom domain, or `status`) changes.
 */
export function invalidateTenantCache(
  tenantId: string,
  scopes: readonly TenantCacheScope[],
): void {
  for (const scope of scopes) {
    revalidateTag(`tenant:${tenantId}:${scope}`, { expire: 0 });
  }
}
