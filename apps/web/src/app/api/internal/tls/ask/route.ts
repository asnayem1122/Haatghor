import { NextResponse, type NextRequest } from "next/server";
import {
  resolveTenantByDomain,
  resolveTenantBySlug,
} from "@haatghor/db/routing";
import {
  normalizeHost,
  RESERVED_SUBDOMAINS,
  SLUG_REGEX,
} from "@haatghor/shared";
import { isAuthorizedBearerToken } from "@/lib/request-helpers";
import {
  getCachedHostResolution,
  setCachedHostHit,
  setCachedHostMiss,
} from "@/lib/valkey";

const TLS_SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
} as const;

function tlsJson(data: Record<string, unknown>, status: number): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: TLS_SECURITY_HEADERS,
  });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (request.headers.get("x-haatghor-surface") !== "api") {
    return new NextResponse("Not Found", {
      status: 404,
      headers: TLS_SECURITY_HEADERS,
    });
  }

  const secret = process.env.INTERNAL_TLS_ASK_SECRET;
  if (
    !isAuthorizedBearerToken(request.headers.get("authorization"), secret)
  ) {
    return tlsJson({ allowed: false, error: "Unauthorized" }, 401);
  }

  const rawDomain = request.nextUrl.searchParams.get("domain");
  const trimmedDomain = rawDomain?.trim().toLowerCase() ?? "";

  if (!trimmedDomain || trimmedDomain.includes(":")) {
    return tlsJson({ allowed: false, error: "Invalid domain parameter" }, 400);
  }

  const rootDomain = process.env.ROOT_DOMAIN ?? "localhost:3000";
  const hostResult = normalizeHost(
    { host: trimmedDomain },
    rootDomain,
    false,
  );

  if (!hostResult.ok) {
    if (
      hostResult.reason === "invalid_slug" ||
      hostResult.reason === "reserved_subdomain"
    ) {
      return tlsJson({ allowed: false }, 403);
    }
    return tlsJson({ allowed: false, error: "Invalid domain parameter" }, 400);
  }

  if (
    hostResult.kind === "tenant_subdomain" &&
    hostResult.slug !== null &&
    SLUG_REGEX.test(hostResult.slug) &&
    !RESERVED_SUBDOMAINS.has(hostResult.slug)
  ) {
    const tenant = await resolveTenantBySlug(hostResult.slug);
    if (tenant?.status === "active") {
      return tlsJson({ allowed: true }, 200);
    }
    return tlsJson({ allowed: false }, 403);
  }

  if (hostResult.kind === "custom_domain") {
    const cacheLookup = await getCachedHostResolution(hostResult.hostname);
    if (cacheLookup.state === "miss_sentinel") {
      return tlsJson({ allowed: false }, 403);
    }
    if (cacheLookup.state === "hit") {
      if (cacheLookup.tenant.status === "active") {
        return tlsJson({ allowed: true }, 200);
      }
      return tlsJson({ allowed: false }, 403);
    }

    const tenant = await resolveTenantByDomain(hostResult.hostname);
    if (tenant === null) {
      await setCachedHostMiss(hostResult.hostname);
      return tlsJson({ allowed: false }, 403);
    }

    await setCachedHostHit(hostResult.hostname, tenant);
    if (tenant.status === "active") {
      return tlsJson({ allowed: true }, 200);
    }
    return tlsJson({ allowed: false }, 403);
  }

  return tlsJson({ allowed: false }, 403);
}
