import "server-only";
import type { Pool } from "pg";
import { z } from "zod";
import { getDefaultDbPool } from "./client";

const resolvedTenantRowSchema = z.object({
  tenant_id: z.string().uuid(),
  slug: z.string().min(1),
  status: z.enum(["active", "suspended"]),
});

export interface ResolvedTenant {
  tenantId: string;
  slug: string;
  status: "active" | "suspended";
}

function mapResolvedRow(row: unknown): ResolvedTenant {
  const parsed = resolvedTenantRowSchema.parse(row);
  return {
    tenantId: parsed.tenant_id,
    slug: parsed.slug,
    status: parsed.status,
  };
}

/**
 * Resolves a tenant by normalized subdomain slug using the `SECURITY DEFINER`
 * `resolve_tenant_by_slug` RPC over a `haatghor_app` pool.
 */
export async function resolveTenantBySlug(
  slug: string,
  pool: Pool = getDefaultDbPool(),
): Promise<ResolvedTenant | null> {
  const result = await pool.query<Record<string, unknown>>(
    "SELECT tenant_id, slug, status FROM public.resolve_tenant_by_slug($1)",
    [slug],
  );
  const row = result.rows[0];
  return row !== undefined ? mapResolvedRow(row) : null;
}

/**
 * Resolves a verified custom domain using the `SECURITY DEFINER`
 * `resolve_tenant_by_domain` RPC over a `haatghor_app` pool.
 */
export async function resolveTenantByDomain(
  hostname: string,
  pool: Pool = getDefaultDbPool(),
): Promise<ResolvedTenant | null> {
  const result = await pool.query<Record<string, unknown>>(
    "SELECT tenant_id, slug, status FROM public.resolve_tenant_by_domain($1)",
    [hostname],
  );
  const row = result.rows[0];
  return row !== undefined ? mapResolvedRow(row) : null;
}
