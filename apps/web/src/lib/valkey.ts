import Redis from "ioredis";
import { z } from "zod";
import type { ResolvedTenant } from "@haatghor/db/routing";

const HOST_CACHE_KEY_PREFIX = "routing:host:";
const POSITIVE_TTL_SECONDS = 300;
const NEGATIVE_TTL_SECONDS = 30;
const NEGATIVE_CACHE_SENTINEL = "__MISS__";

const cachedTenantSchema = z.object({
  tenantId: z.string().uuid(),
  slug: z.string().min(1),
  status: z.enum(["active", "suspended"]),
});

export type HostCacheLookup =
  | { state: "hit"; tenant: ResolvedTenant }
  | { state: "miss_sentinel" }
  | { state: "cache_miss" };

const globalForValkey = globalThis as typeof globalThis & {
  __haatghorValkey?: Redis;
  __haatghorValkeyMissingUrlLogged?: boolean;
};

function logValkeyWarning(event: string, detail: Record<string, unknown>): void {
  console.warn(
    JSON.stringify({
      level: "warn",
      component: "valkey",
      event,
      ...detail,
    }),
  );
}

function logValkeyError(event: string, detail: Record<string, unknown>): void {
  console.error(
    JSON.stringify({
      level: "error",
      component: "valkey",
      event,
      ...detail,
    }),
  );
}

export function buildHostCacheKey(normalizedHostname: string): string {
  return `${HOST_CACHE_KEY_PREFIX}${normalizedHostname.toLowerCase()}`;
}

export function getValkeyClient(): Redis | null {
  const valkeyUrl = process.env.VALKEY_URL;
  if (!valkeyUrl) {
    if (!globalForValkey.__haatghorValkeyMissingUrlLogged) {
      globalForValkey.__haatghorValkeyMissingUrlLogged = true;
      logValkeyWarning("valkey_url_missing", {
        message: "VALKEY_URL is not configured; falling back to PostgreSQL.",
      });
    }
    return null;
  }

  if (!globalForValkey.__haatghorValkey) {
    const client = new Redis(valkeyUrl, {
      commandTimeout: 150,
      connectTimeout: 150,
      enableOfflineQueue: false,
      enableReadyCheck: false,
      maxRetriesPerRequest: 0,
      lazyConnect: true,
    });

    client.on("error", (error: Error) => {
      logValkeyError("valkey_client_error", {
        message: error.message,
      });
    });

    globalForValkey.__haatghorValkey = client;
  }

  return globalForValkey.__haatghorValkey;
}

async function waitForInFlightConnect(client: Redis): Promise<boolean> {
  return new Promise((resolveReady) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      client.off("ready", onReady);
      client.off("error", onFail);
      client.off("close", onFail);
      client.off("end", onFail);
      resolveReady(ok);
    };

    const onReady = () => {
      finish(true);
    };
    const onFail = () => {
      finish(false);
    };

    const timer = setTimeout(() => {
      finish(false);
    }, 150);

    client.once("ready", onReady);
    client.once("error", onFail);
    client.once("close", onFail);
    client.once("end", onFail);
  });
}

async function ensureConnected(client: Redis): Promise<boolean> {
  if (client.status === "ready") {
    return true;
  }
  if (client.status === "wait") {
    await client.connect();
    const statusAfterConnect: string = client.status;
    return statusAfterConnect === "ready";
  }
  if (client.status === "connecting" || client.status === "connect") {
    return waitForInFlightConnect(client);
  }
  return false;
}

export async function getCachedHostResolution(
  normalizedHostname: string,
): Promise<HostCacheLookup> {
  const client = getValkeyClient();
  if (!client) {
    return { state: "cache_miss" };
  }

  const key = buildHostCacheKey(normalizedHostname);
  try {
    const ready = await ensureConnected(client);
    if (!ready) {
      return { state: "cache_miss" };
    }
    const raw = await client.get(key);
    if (raw === null) {
      return { state: "cache_miss" };
    }
    if (raw === NEGATIVE_CACHE_SENTINEL) {
      return { state: "miss_sentinel" };
    }
    const parsedJson: unknown = JSON.parse(raw);
    const parsedTenant = cachedTenantSchema.safeParse(parsedJson);
    if (!parsedTenant.success) {
      logValkeyWarning("valkey_corrupt_host_entry", {
        key,
      });
      return { state: "cache_miss" };
    }
    return { state: "hit", tenant: parsedTenant.data };
  } catch (error: unknown) {
    logValkeyWarning("valkey_get_failed", {
      key,
      message: error instanceof Error ? error.message : String(error),
    });
    return { state: "cache_miss" };
  }
}

export async function setCachedHostHit(
  normalizedHostname: string,
  tenant: ResolvedTenant,
): Promise<void> {
  const client = getValkeyClient();
  if (!client) {
    return;
  }

  const key = buildHostCacheKey(normalizedHostname);
  try {
    const ready = await ensureConnected(client);
    if (!ready) {
      return;
    }
    await client.set(key, JSON.stringify(tenant), "EX", POSITIVE_TTL_SECONDS);
  } catch (error: unknown) {
    logValkeyWarning("valkey_set_hit_failed", {
      key,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function setCachedHostMiss(
  normalizedHostname: string,
): Promise<void> {
  const client = getValkeyClient();
  if (!client) {
    return;
  }

  const key = buildHostCacheKey(normalizedHostname);
  try {
    const ready = await ensureConnected(client);
    if (!ready) {
      return;
    }
    await client.set(
      key,
      NEGATIVE_CACHE_SENTINEL,
      "EX",
      NEGATIVE_TTL_SECONDS,
    );
  } catch (error: unknown) {
    logValkeyWarning("valkey_set_miss_failed", {
      key,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function invalidateHostCache(
  hostnameOrHost: string,
): Promise<void> {
  const client = getValkeyClient();
  if (!client) {
    return;
  }

  const trimmed = hostnameOrHost.trim().toLowerCase();
  const colonIdx = trimmed.indexOf(":");
  const normalizedHostname =
    colonIdx === -1 ? trimmed : trimmed.slice(0, colonIdx);
  if (!normalizedHostname) {
    return;
  }

  const key = buildHostCacheKey(normalizedHostname);
  try {
    const ready = await ensureConnected(client);
    if (!ready) {
      return;
    }
    await client.del(key);
  } catch (error: unknown) {
    logValkeyWarning("valkey_invalidate_host_failed", {
      key,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
