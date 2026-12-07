import "server-only";

export {
  createDbClient,
  createDbPool,
  getDefaultDbClient,
  getDefaultDbPool,
  type DbClient,
  type DbPoolOptions,
  type DbSchema,
  type DbTx,
} from "./client";
export {
  resolveTenantByDomain,
  resolveTenantBySlug,
  type ResolvedTenant,
} from "./routing";
export { getTenantProfileByTenantId } from "./service";
export {
  getActiveTenantId,
  withTenant,
  type WithTenantOptions,
} from "./tenant";
export type {
  Domain,
  NewDomain,
  NewTenant,
  NewTenantProfile,
  Tenant,
  TenantProfile,
} from "./schema/index";
