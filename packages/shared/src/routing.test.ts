import { describe, expect, it } from "vitest";
import {
  isValidCustomDomain,
  normalizeHost,
  RESERVED_SUBDOMAINS,
  SLUG_REGEX,
  type HeaderGetter,
} from "./routing";

function headersOf(entries: Record<string, string>): HeaderGetter {
  const map = new Map<string, string>();
  for (const [key, value] of Object.entries(entries)) {
    map.set(key.toLowerCase(), value);
  }
  return {
    get(name: string): string | null {
      return map.get(name.toLowerCase()) ?? null;
    },
  };
}

describe("shared routing constants", () => {
  it("contains expected reserved subdomains", () => {
    for (const sub of [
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
      "hg-internal",
      "_dev",
    ]) {
      expect(RESERVED_SUBDOMAINS.has(sub)).toBe(true);
    }
  });

  it("validates 3-63 char lowercase alphanumeric/hyphen slugs", () => {
    expect(SLUG_REGEX.test("abc")).toBe(true);
    expect(SLUG_REGEX.test("jamdani-dhaka-01")).toBe(true);
    expect(SLUG_REGEX.test("a".repeat(63))).toBe(true);

    expect(SLUG_REGEX.test("ab")).toBe(false);
    expect(SLUG_REGEX.test("a".repeat(64))).toBe(false);
    expect(SLUG_REGEX.test("-jamdani")).toBe(false);
    expect(SLUG_REGEX.test("jamdani-")).toBe(false);
    expect(SLUG_REGEX.test("Jamdani")).toBe(false);
    expect(SLUG_REGEX.test("jam_dani")).toBe(false);
  });
});

describe("isValidCustomDomain", () => {
  it("accepts valid FQDNs including punycode", () => {
    expect(isValidCustomDomain("jamdani.example.com")).toBe(true);
    expect(isValidCustomDomain("shop.jamdani.com.bd")).toBe(true);
    expect(isValidCustomDomain("xn--bcher-kva.example")).toBe(true);
  });

  it("rejects single-label hosts, trailing dots, >253 chars, invalid labels, and IP literals", () => {
    expect(isValidCustomDomain("localhost")).toBe(false);
    expect(isValidCustomDomain("jamdani.example.com.")).toBe(false);
    expect(isValidCustomDomain(".example.com")).toBe(false);
    expect(isValidCustomDomain("bad..example.com")).toBe(false);
    expect(isValidCustomDomain("-bad.example.com")).toBe(false);
    expect(isValidCustomDomain("bad-.example.com")).toBe(false);
    expect(isValidCustomDomain("Bad.Example.com")).toBe(false);
    expect(isValidCustomDomain("127.0.0.1")).toBe(false);
    expect(isValidCustomDomain("192.168.1.10")).toBe(false);
    expect(isValidCustomDomain("example.123")).toBe(false);
    expect(isValidCustomDomain("[::1]")).toBe(false);
    expect(isValidCustomDomain(`${"a".repeat(64)}.example.com`)).toBe(false);
    expect(isValidCustomDomain(`${"a.".repeat(126)}com`)).toBe(false);
  });
});

describe("normalizeHost (production ROOT_DOMAIN=haatghor.com.bd)", () => {
  const prodRoot = "haatghor.com.bd";

  it("classifies platform hosts and normalizes case and standard ports", () => {
    expect(
      normalizeHost(headersOf({ host: "Haatghor.COM.BD" }), prodRoot, false),
    ).toEqual({
      ok: true,
      hostname: "haatghor.com.bd",
      kind: "marketing",
      slug: null,
    });

    expect(
      normalizeHost(
        headersOf({ host: "WWW.haatghor.com.bd:443" }),
        prodRoot,
        false,
      ),
    ).toEqual({
      ok: true,
      hostname: "www.haatghor.com.bd",
      kind: "marketing",
      slug: null,
    });

    expect(
      normalizeHost(
        headersOf({ host: "app.haatghor.com.bd:80" }),
        prodRoot,
        false,
      ),
    ).toEqual({
      ok: true,
      hostname: "app.haatghor.com.bd",
      kind: "dashboard",
      slug: null,
    });

    expect(
      normalizeHost(
        headersOf({ host: "api.haatghor.com.bd" }),
        prodRoot,
        false,
      ),
    ).toEqual({
      ok: true,
      hostname: "api.haatghor.com.bd",
      kind: "api",
      slug: null,
    });
  });

  it("classifies valid tenant subdomains and custom domains", () => {
    expect(
      normalizeHost(
        headersOf({ host: "Jamdani.Haatghor.Com.Bd:443" }),
        prodRoot,
        false,
      ),
    ).toEqual({
      ok: true,
      hostname: "jamdani.haatghor.com.bd",
      kind: "tenant_subdomain",
      slug: "jamdani",
    });

    expect(
      normalizeHost(
        headersOf({ host: "Shop.Jamdani.Com:443" }),
        prodRoot,
        false,
      ),
    ).toEqual({
      ok: true,
      hostname: "shop.jamdani.com",
      kind: "custom_domain",
      slug: null,
    });
  });

  it("ignores X-Forwarded-Host when trustProxyHeaders is false", () => {
    expect(
      normalizeHost(
        headersOf({
          host: "jamdani.haatghor.com.bd",
          "x-forwarded-host": "evil.example.com",
        }),
        prodRoot,
        false,
      ),
    ).toEqual({
      ok: true,
      hostname: "jamdani.haatghor.com.bd",
      kind: "tenant_subdomain",
      slug: "jamdani",
    });
  });

  it("uses X-Forwarded-Host when trustProxyHeaders is true", () => {
    expect(
      normalizeHost(
        headersOf({
          host: "127.0.0.1:3000",
          "x-forwarded-host": "shop.jamdani.com:443",
        }),
        prodRoot,
        true,
      ),
    ).toEqual({
      ok: true,
      hostname: "shop.jamdani.com",
      kind: "custom_domain",
      slug: null,
    });
  });

  it("rejects arbitrary ports, IP literals, multi-value headers, trailing dots, and invalid/reserved slugs", () => {
    expect(
      normalizeHost(
        headersOf({ host: "jamdani.haatghor.com.bd:3000" }),
        prodRoot,
        false,
      ),
    ).toEqual({ ok: false, reason: "invalid_port" });

    expect(
      normalizeHost(headersOf({ host: "127.0.0.1" }), prodRoot, false),
    ).toEqual({ ok: false, reason: "ip_literal" });

    expect(
      normalizeHost(headersOf({ host: "[::1]:443" }), prodRoot, false),
    ).toEqual({ ok: false, reason: "ip_literal" });

    expect(
      normalizeHost(headersOf({ host: "2001:db8::1" }), prodRoot, false),
    ).toEqual({ ok: false, reason: "ip_literal" });

    expect(
      normalizeHost(
        headersOf({ host: "jamdani.haatghor.com.bd." }),
        prodRoot,
        false,
      ),
    ).toEqual({ ok: false, reason: "trailing_dot" });

    expect(
      normalizeHost(
        headersOf({
          host: "jamdani.haatghor.com.bd",
          "x-forwarded-host": "jamdani.haatghor.com.bd, evil.com",
        }),
        prodRoot,
        true,
      ),
    ).toEqual({ ok: false, reason: "multi_value_host" });

    expect(
      normalizeHost(
        { host: ["a.haatghor.com.bd", "b.haatghor.com.bd"] },
        prodRoot,
        false,
      ),
    ).toEqual({ ok: false, reason: "multi_value_host" });

    expect(
      normalizeHost(
        headersOf({ host: "admin.haatghor.com.bd" }),
        prodRoot,
        false,
      ),
    ).toEqual({ ok: false, reason: "reserved_subdomain" });

    expect(
      normalizeHost(
        headersOf({ host: "hg-internal.haatghor.com.bd" }),
        prodRoot,
        false,
      ),
    ).toEqual({ ok: false, reason: "reserved_subdomain" });

    expect(
      normalizeHost(
        headersOf({ host: "a.b.haatghor.com.bd" }),
        prodRoot,
        false,
      ),
    ).toEqual({ ok: false, reason: "invalid_slug" });

    expect(
      normalizeHost(
        headersOf({ host: "ab.haatghor.com.bd" }),
        prodRoot,
        false,
      ),
    ).toEqual({ ok: false, reason: "invalid_slug" });

    expect(normalizeHost(headersOf({}), prodRoot, false)).toEqual({
      ok: false,
      reason: "missing_host",
    });

    expect(
      normalizeHost(
        headersOf({ host: "bad host.com" }),
        prodRoot,
        false,
      ),
    ).toEqual({ ok: false, reason: "invalid_hostname" });
  });
});

describe("normalizeHost (local ROOT_DOMAIN=localhost:3000)", () => {
  const localRoot = "localhost:3000";

  it("allows configured local port and classifies local platform and tenant hosts", () => {
    expect(
      normalizeHost(headersOf({ host: "localhost:3000" }), localRoot, false),
    ).toEqual({
      ok: true,
      hostname: "localhost",
      kind: "marketing",
      slug: null,
    });

    expect(
      normalizeHost(
        headersOf({ host: "app.localhost:3000" }),
        localRoot,
        false,
      ),
    ).toEqual({
      ok: true,
      hostname: "app.localhost",
      kind: "dashboard",
      slug: null,
    });

    expect(
      normalizeHost(
        headersOf({ host: "jamdani.localhost:3000" }),
        localRoot,
        false,
      ),
    ).toEqual({
      ok: true,
      hostname: "jamdani.localhost",
      kind: "tenant_subdomain",
      slug: "jamdani",
    });
  });

  it("rejects mismatched local ports", () => {
    expect(
      normalizeHost(
        headersOf({ host: "jamdani.localhost:8080" }),
        localRoot,
        false,
      ),
    ).toEqual({ ok: false, reason: "invalid_port" });
  });
});
