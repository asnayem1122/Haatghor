export const HOST_CACHE_KEY_PREFIX = "routing:host:";

export function buildHostCacheKey(normalizedHostname: string): string {
  return `${HOST_CACHE_KEY_PREFIX}${normalizedHostname.trim().toLowerCase()}`;
}

export type BetterAuthBaseUrlEnv = Record<string, string | undefined>;

/**
 * Resolves the canonical Better Auth origin (`app.<ROOT_DOMAIN>` or `BETTER_AUTH_URL`
 * without a trailing slash). Accepts either `(rootDomain?, envUrl?)` or an env object.
 */
export function getBetterAuthBaseUrl(
  rootDomainOrEnv?: string | BetterAuthBaseUrlEnv,
  envUrl?: string,
): string {
  if (typeof rootDomainOrEnv === "object") {
    const configured = rootDomainOrEnv.BETTER_AUTH_URL?.trim();
    if (configured) {
      return configured.replace(/\/+$/, "");
    }
    const rootDomain = rootDomainOrEnv.ROOT_DOMAIN?.trim() || "localhost:3000";
    return `http://app.${rootDomain}`;
  }

  const configured = envUrl?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  const rootDomain = rootDomainOrEnv?.trim() || "localhost:3000";
  return `http://app.${rootDomain}`;
}

export const RESERVED_SUBDOMAIN_LIST = [
  "www",
  "app",
  "api",
  "admin",
  "auth",
  "cdn",
  "media",
  "assets",
  "status",
  "docs",
  "support",
  "billing",
  "webhooks",
  "shops",
  "cname",
  "hg-internal",
  "_dev",
] as const;

export const RESERVED_SUBDOMAINS: ReadonlySet<string> = new Set(
  RESERVED_SUBDOMAIN_LIST,
);

/**
 * Matches valid tenant subdomain slugs: 3-63 lowercase alphanumeric or hyphen
 * characters, with no leading or trailing hyphen.
 */
export const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

const DNS_LABEL_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4_LITERAL_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export interface HeaderGetter {
  get(name: string): string | null;
}

export type HeaderInput =
  | HeaderGetter
  | Record<string, string | string[] | undefined>;

export type HostKind =
  | "marketing"
  | "dashboard"
  | "api"
  | "tenant_subdomain"
  | "custom_domain";

export type HostRejectionReason =
  | "missing_host"
  | "multi_value_host"
  | "invalid_port"
  | "ip_literal"
  | "trailing_dot"
  | "invalid_hostname"
  | "invalid_slug"
  | "reserved_subdomain";

export type NormalizedHostResult =
  | {
      ok: true;
      hostname: string;
      kind: HostKind;
      slug: string | null;
    }
  | {
      ok: false;
      reason: HostRejectionReason;
    };

function readHeaderValue(
  headers: HeaderInput,
  headerName: string,
): { value: string | null; multiValue: boolean } {
  if (typeof (headers as HeaderGetter).get === "function") {
    const val = (headers as HeaderGetter).get(headerName);
    if (val === null) {
      return { value: null, multiValue: false };
    }
    return { value: val, multiValue: val.includes(",") };
  }

  const record = headers as Record<string, string | string[] | undefined>;
  const target = headerName.toLowerCase();
  for (const [key, raw] of Object.entries(record)) {
    if (key.toLowerCase() !== target || raw === undefined) {
      continue;
    }
    if (Array.isArray(raw)) {
      if (raw.length === 0) {
        return { value: null, multiValue: false };
      }
      if (raw.length > 1) {
        return { value: null, multiValue: true };
      }
      const single = raw[0] ?? "";
      return { value: single, multiValue: single.includes(",") };
    }
    return { value: raw, multiValue: raw.includes(",") };
  }
  return { value: null, multiValue: false };
}

function parseRootDomain(rootDomain: string): {
  rootHostname: string;
  rootPort: string | null;
} {
  const trimmed = rootDomain.trim().toLowerCase();
  if (!trimmed || trimmed.endsWith(".") || trimmed.includes(",")) {
    throw new Error(`Invalid ROOT_DOMAIN configuration: "${rootDomain}".`);
  }

  const colonIdx = trimmed.indexOf(":");
  if (colonIdx === -1) {
    return { rootHostname: trimmed, rootPort: null };
  }

  if (trimmed.indexOf(":", colonIdx + 1) !== -1) {
    throw new Error(`Invalid ROOT_DOMAIN configuration: "${rootDomain}".`);
  }

  const rootHostname = trimmed.slice(0, colonIdx);
  const rootPort = trimmed.slice(colonIdx + 1);
  if (!rootHostname || !/^\d+$/.test(rootPort)) {
    throw new Error(`Invalid ROOT_DOMAIN configuration: "${rootDomain}".`);
  }

  return { rootHostname, rootPort };
}

const RESERVED_LOCAL_TLDS: ReadonlySet<string> = new Set([
  "localhost",
  "local",
  "internal",
]);

/**
 * Validates a normalized custom domain hostname according to DNS rules:
 * - <= 253 characters total
 * - At least two DNS labels (FQDN), no trailing dot
 * - Each label 1-63 chars `[a-z0-9-]` with no leading/trailing hyphen
 * - Not an IPv4/IPv6 literal or port-bearing hostname
 * - Non-numeric TLD of at least 2 characters, excluding local/reserved TLDs
 *   (`.localhost`, `.local`, `.internal`)
 * - When `rootDomain` is supplied, also rejects `<ROOT_DOMAIN>` and `*.<ROOT_DOMAIN>`
 */
export function isValidCustomDomain(
  hostname: string,
  rootDomain?: string,
): boolean {
  if (
    !hostname ||
    hostname.length > 253 ||
    hostname.endsWith(".") ||
    hostname.startsWith(".") ||
    hostname !== hostname.toLowerCase()
  ) {
    return false;
  }

  if (
    hostname.includes(":") ||
    hostname.includes("[") ||
    hostname.includes("]") ||
    IPV4_LITERAL_REGEX.test(hostname)
  ) {
    return false;
  }

  const labels = hostname.split(".");
  if (labels.length < 2) {
    return false;
  }

  for (const label of labels) {
    if (!DNS_LABEL_REGEX.test(label)) {
      return false;
    }
  }

  const tld = labels[labels.length - 1];
  if (
    !tld ||
    tld.length < 2 ||
    /^\d+$/.test(tld) ||
    RESERVED_LOCAL_TLDS.has(tld)
  ) {
    return false;
  }

  if (rootDomain !== undefined) {
    const { rootHostname } = parseRootDomain(rootDomain);
    if (
      hostname === rootHostname ||
      hostname.endsWith(`.${rootHostname}`)
    ) {
      return false;
    }
  }

  return true;
}

/**
 * Validates that a candidate custom domain is syntactically valid and eligible
 * for tenant registration (rejects `<ROOT_DOMAIN>`, `*.<ROOT_DOMAIN>`, local TLDs,
 * and port-bearing hostnames).
 */
export function isRegisterableCustomDomain(
  hostname: string,
  rootDomain: string,
): boolean {
  return isValidCustomDomain(hostname, rootDomain);
}

function isValidPortForRoot(port: string, rootPort: string | null): boolean {
  if (!/^\d+$/.test(port)) {
    return false;
  }
  const portNum = Number(port);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    return false;
  }
  if (rootPort !== null) {
    return port === rootPort;
  }
  return port === "80" || port === "443";
}

/**
 * Normalizes and classifies an incoming request's host header (`X-Forwarded-Host`
 * only when `trustProxyHeaders === true`, otherwise `Host`).
 */
export function normalizeHost(
  headers: HeaderInput,
  rootDomain: string,
  trustProxyHeaders: boolean,
): NormalizedHostResult {
  const { rootHostname, rootPort } = parseRootDomain(rootDomain);

  let selected = trustProxyHeaders
    ? readHeaderValue(headers, "x-forwarded-host")
    : { value: null, multiValue: false };

  if (selected.multiValue) {
    return { ok: false, reason: "multi_value_host" };
  }

  if (selected.value === null || selected.value.trim() === "") {
    selected = readHeaderValue(headers, "host");
    if (selected.multiValue) {
      return { ok: false, reason: "multi_value_host" };
    }
  }

  if (selected.value === null || selected.value.trim() === "") {
    return { ok: false, reason: "missing_host" };
  }

  const rawHost = selected.value.trim().toLowerCase();
  if (/\s/.test(rawHost) || /[/@?#\\]/.test(rawHost)) {
    return { ok: false, reason: "invalid_hostname" };
  }

  if (rawHost.startsWith("[") || rawHost.includes("]")) {
    return { ok: false, reason: "ip_literal" };
  }

  const firstColon = rawHost.indexOf(":");
  let hostname = rawHost;
  if (firstColon !== -1) {
    if (rawHost.indexOf(":", firstColon + 1) !== -1) {
      return { ok: false, reason: "ip_literal" };
    }
    hostname = rawHost.slice(0, firstColon);
    const port = rawHost.slice(firstColon + 1);
    if (!isValidPortForRoot(port, rootPort)) {
      return { ok: false, reason: "invalid_port" };
    }
  }

  if (!hostname) {
    return { ok: false, reason: "missing_host" };
  }

  if (hostname.endsWith(".")) {
    return { ok: false, reason: "trailing_dot" };
  }

  if (IPV4_LITERAL_REGEX.test(hostname)) {
    return { ok: false, reason: "ip_literal" };
  }

  if (hostname === rootHostname || hostname === `www.${rootHostname}`) {
    return { ok: true, hostname, kind: "marketing", slug: null };
  }

  if (hostname === `app.${rootHostname}`) {
    return { ok: true, hostname, kind: "dashboard", slug: null };
  }

  if (hostname === `api.${rootHostname}`) {
    return { ok: true, hostname, kind: "api", slug: null };
  }

  const rootSuffix = `.${rootHostname}`;
  if (hostname.endsWith(rootSuffix)) {
    const candidateSlug = hostname.slice(0, -rootSuffix.length);
    if (!candidateSlug || candidateSlug.includes(".")) {
      return { ok: false, reason: "invalid_slug" };
    }
    if (RESERVED_SUBDOMAINS.has(candidateSlug)) {
      return { ok: false, reason: "reserved_subdomain" };
    }
    if (!SLUG_REGEX.test(candidateSlug)) {
      return { ok: false, reason: "invalid_slug" };
    }
    return {
      ok: true,
      hostname,
      kind: "tenant_subdomain",
      slug: candidateSlug,
    };
  }

  if (!isValidCustomDomain(hostname)) {
    return { ok: false, reason: "invalid_hostname" };
  }

  return {
    ok: true,
    hostname,
    kind: "custom_domain",
    slug: null,
  };
}
