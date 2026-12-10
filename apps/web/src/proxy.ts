import { NextResponse, type NextRequest } from "next/server";
import type { Pool } from "pg";
import { createDbPool } from "@haatghor/db/client";
import {
  resolveTenantByDomain,
  resolveTenantBySlug,
  type ResolvedTenant,
} from "@haatghor/db/routing";
import { normalizeHost } from "@haatghor/shared";
import {
  getCachedHostResolution,
  setCachedHostHit,
  setCachedHostMiss,
} from "./lib/valkey";

const globalForProxyPool = globalThis as typeof globalThis & {
  __haatghorProxyPool?: Pool;
};

function getProxyPool(): Pool {
  if (!globalForProxyPool.__haatghorProxyPool) {
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) {
      throw new Error(
        "DATABASE_URL is required for proxy tenant fallback resolution.",
      );
    }
    globalForProxyPool.__haatghorProxyPool = createDbPool(databaseUrl, {
      max: 3,
      connectionTimeoutMillis: 250,
      idleTimeoutMillis: 10000,
    });
  }
  return globalForProxyPool.__haatghorProxyPool;
}

function stripUntrustedTenantHeaders(source: Headers): Headers {
  const cleaned = new Headers();
  for (const [key, value] of source.entries()) {
    const lowerKey = key.toLowerCase();
    if (
      lowerKey.startsWith("x-haatghor-") ||
      lowerKey.startsWith("x-tenant-")
    ) {
      continue;
    }
    cleaned.append(key, value);
  }
  return cleaned;
}

function isApiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

function isAllowedDashboardApiPath(pathname: string): boolean {
  return (
    pathname === "/api/auth" ||
    pathname.startsWith("/api/auth/") ||
    pathname === "/api/dashboard" ||
    pathname.startsWith("/api/dashboard/")
  );
}

function isAllowedStorefrontApiPath(pathname: string): boolean {
  return (
    pathname === "/api/storefront" || pathname.startsWith("/api/storefront/")
  );
}

function isAllowedApiHostPath(pathname: string): boolean {
  return (
    pathname === "/api/health" ||
    pathname.startsWith("/api/internal/") ||
    pathname.startsWith("/api/webhooks/")
  );
}

export function getInternalRewriteOrigin(
  port: string = process.env.PORT || "3000",
  requestOrigin?: string,
): string {
  if (process.env.VERCEL === "1" && requestOrigin !== undefined) {
    return new URL(requestOrigin).origin;
  }

  const rawHostname = process.env.HOSTNAME?.trim() || "localhost";
  const hostname = rawHostname === "0.0.0.0" ? "127.0.0.1" : rawHostname;
  const resolvedPort = port.trim() || "3000";
  return `http://${hostname}:${resolvedPort}`;
}

function internalRewrite(
  request: NextRequest,
  internalPrefix: string,
  init?: {
    status?: number;
    headers?: Record<string, string>;
    request?: { headers: Headers };
    preservePath?: boolean;
  },
): NextResponse {
  const preservePath = init?.preservePath ?? true;
  const suffix =
    !preservePath || request.nextUrl.pathname === "/"
      ? ""
      : request.nextUrl.pathname;
  const search = preservePath ? request.nextUrl.search : "";
  const internalPath = `${internalPrefix}${suffix}${search}`;
  // Anchor rewrite origin to the server's initURL origin (HOSTNAME:PORT) so
  // Next.js relativizes it to an internal App Router rewrite instead of
  // treating multi-tenant Host headers as external HTTP proxy rewrites.
  const destinationUrl = new URL(
    internalPath,
    getInternalRewriteOrigin(
      process.env.PORT || "3000",
      request.nextUrl.origin,
    ),
  );

  return NextResponse.rewrite(destinationUrl, {
    ...(init?.status !== undefined ? { status: init.status } : {}),
    ...(init?.headers !== undefined ? { headers: init.headers } : {}),
    ...(init?.request !== undefined ? { request: init.request } : {}),
  });
}

function notFoundResponse(): NextResponse {
  return new NextResponse("Not Found", {
    status: 404,
    headers: { "Cache-Control": "no-store" },
  });
}

function badRequestResponse(reason: string): NextResponse {
  return new NextResponse(`Bad Request: ${reason}`, {
    status: 400,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;

  // 1. Direct external access to internal routes (and /_dev/* in production) fails closed
  if (
    pathname === "/hg-internal" ||
    pathname.startsWith("/hg-internal/") ||
    (process.env.NODE_ENV === "production" &&
      (pathname === "/_dev" || pathname.startsWith("/_dev/")))
  ) {
    return notFoundResponse();
  }

  // 2. /api/health bypasses Valkey and PostgreSQL completely on any host
  if (pathname === "/api/health") {
    return NextResponse.next();
  }

  // 3. Strip all inbound x-haatghor-* and x-tenant-* headers
  const sanitizedHeaders = stripUntrustedTenantHeaders(request.headers);
  const requestId = crypto.randomUUID();
  sanitizedHeaders.set("x-haatghor-request-id", requestId);

  // 4. Normalize host
  const rootDomain = process.env.ROOT_DOMAIN ?? "localhost:3000";
  const trustProxyHeaders = process.env.TRUST_PROXY_HEADERS === "true";
  const hostResult = normalizeHost(
    request.headers,
    rootDomain,
    trustProxyHeaders,
  );

  if (!hostResult.ok) {
    if (
      hostResult.reason === "invalid_slug" ||
      hostResult.reason === "reserved_subdomain"
    ) {
      return notFoundResponse();
    }
    console.warn(
      JSON.stringify({
        level: "warn",
        component: "proxy",
        event: "invalid_host_rejected",
        requestId,
        reason: hostResult.reason,
      }),
    );
    return badRequestResponse(hostResult.reason);
  }

  // 5. Platform hosts (<ROOT_DOMAIN>, www, app, api)
  if (hostResult.kind === "marketing") {
    if (isApiPath(pathname)) {
      return notFoundResponse();
    }
    sanitizedHeaders.set("x-haatghor-surface", "marketing");
    return internalRewrite(request, "/hg-internal/marketing", {
      request: { headers: sanitizedHeaders },
    });
  }

  if (hostResult.kind === "dashboard") {
    sanitizedHeaders.set("x-haatghor-surface", "dashboard");
    if (isApiPath(pathname)) {
      if (isAllowedDashboardApiPath(pathname)) {
        return NextResponse.next({
          request: { headers: sanitizedHeaders },
        });
      }
      return notFoundResponse();
    }
    return internalRewrite(request, "/hg-internal/dashboard", {
      request: { headers: sanitizedHeaders },
    });
  }

  if (hostResult.kind === "api") {
    if (!isAllowedApiHostPath(pathname)) {
      return notFoundResponse();
    }
    sanitizedHeaders.set("x-haatghor-surface", "api");
    return NextResponse.next({
      request: { headers: sanitizedHeaders },
    });
  }

  // 6. Tenant host (<slug>.<ROOT_DOMAIN> or verified custom domain)
  const cacheLookup = await getCachedHostResolution(hostResult.hostname);
  if (cacheLookup.state === "miss_sentinel") {
    return notFoundResponse();
  }

  let tenant: ResolvedTenant | null = null;
  if (cacheLookup.state === "hit") {
    tenant = cacheLookup.tenant;
  } else {
    try {
      const proxyPool = getProxyPool();
      tenant =
        hostResult.kind === "tenant_subdomain" && hostResult.slug !== null
          ? await resolveTenantBySlug(hostResult.slug, proxyPool)
          : await resolveTenantByDomain(hostResult.hostname, proxyPool);
    } catch (error: unknown) {
      console.error(
        JSON.stringify({
          level: "error",
          component: "proxy",
          event: "proxy_db_fallback_unavailable",
          requestId,
          host: hostResult.hostname,
          message: error instanceof Error ? error.message : String(error),
        }),
      );
      return new NextResponse("Service Unavailable", {
        status: 503,
        headers: {
          "Retry-After": "5",
          "Cache-Control": "no-store",
        },
      });
    }

    if (tenant === null) {
      await setCachedHostMiss(hostResult.hostname);
      return notFoundResponse();
    }

    await setCachedHostHit(hostResult.hostname, tenant);
  }

  if (tenant.status !== "active") {
    sanitizedHeaders.set("x-haatghor-surface", "suspended");
    return internalRewrite(request, "/hg-internal/suspended", {
      status: 403,
      headers: {
        "Cache-Control": "no-store",
      },
      request: { headers: sanitizedHeaders },
      preservePath: false,
    });
  }

  sanitizedHeaders.set("x-haatghor-surface", "storefront");
  sanitizedHeaders.set("x-haatghor-tenant-id", tenant.tenantId);
  sanitizedHeaders.set("x-haatghor-tenant-slug", tenant.slug);

  if (isApiPath(pathname)) {
    if (isAllowedStorefrontApiPath(pathname)) {
      return NextResponse.next({
        request: { headers: sanitizedHeaders },
      });
    }
    return notFoundResponse();
  }

  const rawLocaleCookie = request.cookies.get("hg_locale")?.value;
  const localePref =
    rawLocaleCookie === "en" || rawLocaleCookie === "bn"
      ? rawLocaleCookie
      : "default";

  const isOrderReceiptRoute =
    pathname === "/orders" || pathname.startsWith("/orders/");

  return internalRewrite(
    request,
    `/hg-internal/sites/${tenant.tenantId}/${localePref}`,
    {
      headers: {
        "Cache-Control": isOrderReceiptRoute
          ? "no-store, private"
          : "private, no-cache",
        ...(isOrderReceiptRoute ? { "Referrer-Policy": "no-referrer" } : {}),
      },
      request: { headers: sanitizedHeaders },
    },
  );
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|brand/|favicon\\.ico).*)"],
};
