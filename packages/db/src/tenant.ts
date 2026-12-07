import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { getDefaultDbClient, type DbClient, type DbTx } from "./client";

const tenantIdSchema = z.string().uuid();

interface ActiveTenantContext {
  tenantId: string;
  tx: DbTx;
}

const tenantContextStorage = new AsyncLocalStorage<ActiveTenantContext>();

export interface WithTenantOptions {
  db?: DbClient;
}

/**
 * Returns the active transaction-bound tenant ID if executing inside `withTenant()`.
 */
export function getActiveTenantId(): string | undefined {
  return tenantContextStorage.getStore()?.tenantId;
}

/**
 * Executes `fn` inside a PostgreSQL transaction scoped to `tenantId` via
 * transaction-local `set_config('app.tenant_id', $1, true)`.
 *
 * Nested calls with a matching `tenantId` reuse the active transaction;
 * nested calls with a mismatched `tenantId` fail closed by throwing.
 */
export async function withTenant<T>(
  tenantId: string,
  fn: (tx: DbTx) => Promise<T>,
  options?: WithTenantOptions,
): Promise<T> {
  const validTenantId = tenantIdSchema.parse(tenantId);
  const activeContext = tenantContextStorage.getStore();

  if (activeContext) {
    if (activeContext.tenantId !== validTenantId) {
      throw new Error(
        `Tenant context mismatch: active tenant ${activeContext.tenantId} cannot switch to ${validTenantId}.`,
      );
    }
    return fn(activeContext.tx);
  }

  const client = options?.db ?? getDefaultDbClient();
  return client.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.tenant_id', ${validTenantId}, true)`,
    );
    return tenantContextStorage.run({ tenantId: validTenantId, tx }, () =>
      fn(tx),
    );
  });
}
