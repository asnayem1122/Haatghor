import "server-only";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema/index";

export interface DbPoolOptions {
  max?: number;
  connectionTimeoutMillis?: number;
  idleTimeoutMillis?: number;
}

export type DbSchema = typeof schema;
export type DbClient = NodePgDatabase<DbSchema>;
export type DbTx = Parameters<Parameters<DbClient["transaction"]>[0]>[0];

const globalForDb = globalThis as typeof globalThis & {
  __haatghorAppPool?: Pool;
  __haatghorAppDb?: DbClient & { $client: Pool };
};

/**
 * Creates a PostgreSQL connection pool. Defaults to `max: 10` for the
 * main `haatghor_app` runtime pool (`NOBYPASSRLS`).
 */
export function createDbPool(
  connectionString: string,
  options?: DbPoolOptions,
): Pool {
  if (!connectionString) {
    throw new Error("DATABASE_URL is required to initialize the database pool.");
  }

  return new Pool({
    connectionString,
    max: options?.max ?? 10,
    ...(options?.connectionTimeoutMillis !== undefined
      ? { connectionTimeoutMillis: options.connectionTimeoutMillis }
      : {}),
    ...(options?.idleTimeoutMillis !== undefined
      ? { idleTimeoutMillis: options.idleTimeoutMillis }
      : {}),
  });
}

export function createDbClient(pool: Pool): DbClient & { $client: Pool } {
  return drizzle(pool, { schema });
}

/**
 * Returns the `globalThis`-anchored default `haatghor_app` pool (`max: 10`).
 */
export function getDefaultDbPool(): Pool {
  if (!globalForDb.__haatghorAppPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error(
        "DATABASE_URL is required to initialize the default haatghor_app pool.",
      );
    }
    globalForDb.__haatghorAppPool = createDbPool(connectionString, {
      max: 10,
      connectionTimeoutMillis: 2000,
    });
  }
  return globalForDb.__haatghorAppPool;
}

/**
 * Returns the `globalThis`-anchored default Drizzle client bound to `haatghor_app`.
 */
export function getDefaultDbClient(): DbClient & { $client: Pool } {
  if (!globalForDb.__haatghorAppDb) {
    globalForDb.__haatghorAppDb = createDbClient(getDefaultDbPool());
  }
  return globalForDb.__haatghorAppDb;
}
