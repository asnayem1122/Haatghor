import "server-only";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { DbTx } from "./client";
import { tenantProfiles, type TenantProfile } from "./schema/index";

const tenantIdSchema = z.string().uuid();

/**
 * Reads a tenant's profile inside an active `withTenant()` transaction.
 */
export async function getTenantProfileByTenantId(
  tx: DbTx,
  tenantId: string,
): Promise<TenantProfile | null> {
  const validTenantId = tenantIdSchema.parse(tenantId);
  const rows = await tx
    .select({
      id: tenantProfiles.id,
      tenantId: tenantProfiles.tenantId,
      displayName: tenantProfiles.displayName,
      tagline: tenantProfiles.tagline,
      updatedAt: tenantProfiles.updatedAt,
    })
    .from(tenantProfiles)
    .where(eq(tenantProfiles.tenantId, validTenantId))
    .limit(1);

  return rows[0] ?? null;
}
