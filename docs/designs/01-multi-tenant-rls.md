# Gate 1: Multi-Tenant Routing, PostgreSQL 18 RLS Core & Tenant Cache Isolation

* **Author:** MD. Ahnaf Shahryar Nayem (@asnayem1122)
* **Status:** Proposed
* **Date:** 2026-12-07

## Overview

Gate 1 builds the multi-tenant isolation foundation for Haatghor across three boundaries: Next.js 16.5 request routing (`apps/web/src/proxy.ts`), PostgreSQL 18 Row-Level Security with Drizzle ORM `0.45.4` (`packages/db`), and Next.js `'use cache'` tenant isolation (`apps/web`). Every incoming request is normalized, stripped of untrusted tenant headers, and mapped to an active tenant before reaching route handlers or cached renderers. Every database query executes inside a transaction-scoped `withTenant()` wrapper over the `NOBYPASSRLS` role `haatghor_app`, and every cached read model takes an explicit `tenantId: string` parameter and `tenant:<id>:*` cache tag.

## The Problem

Multi-tenant commerce platforms suffer cross-tenant data exposure when tenant isolation relies on developer discipline alone. A single missing `WHERE tenant_id = ...` clause, a shared connection pool with session-level state, an un-scoped cache key, or an unverified `Host` / `X-Forwarded-Host` header exposes one merchant's store data or admin surface to another. At the same time, enforcing `FORCE ROW LEVEL SECURITY` on `tenants` and `domains` creates a bootstrapping problem: `proxy.ts` must resolve an incoming hostname to a `tenant_id` before `app.tenant_id` is known, without opening `tenants` or `domains` to table-wide enumeration and without letting random-subdomain traffic exhaust the main PostgreSQL connection pool during a Valkey outage.

Gate 1 resolves these problems before any catalog, checkout, or payment feature is built by establishing:
1. A strict host-to-route matrix and fail-closed Valkey-backed resolver in `apps/web/src/proxy.ts`.
2. A dual-role PostgreSQL 18 schema (`haatghor_migrator` + `haatghor_app` `NOBYPASSRLS`) with `FORCE ROW LEVEL SECURITY`, `uuidv7()` keys, `resolve_tenant_by_slug()` / `resolve_tenant_by_domain()`, and `withTenant()`.
3. A verifiable Next.js 16.5 `'use cache'` isolation pattern backed by `tenant_profiles` and a real `next build && next start` 2-tenant leak test.
4. Automated ESLint boundary rules (enforcing [AGENTS.md](../AGENTS.md)) and real PostgreSQL 18 / Valkey 9.2 tests (zero mocks).

## Goals

* **Host & Origin Isolation (`apps/web/src/proxy.ts`):** Route `<ROOT_DOMAIN>`/`www` to `/hg-internal/marketing`, `app.<ROOT_DOMAIN>` to `/hg-internal/dashboard`, `api.<ROOT_DOMAIN>` to `/api`, and `<slug>.<ROOT_DOMAIN>` or verified custom domains to `/hg-internal/sites/[tenantId]`. Block direct external `/hg-internal/*` (and `/_dev/*` in production) with `404`, strip inbound `x-haatghor-*` / `x-tenant-*` headers, enforce default-deny `/api/*` allowlists per host, and keep `/api/health` independent of Valkey and PostgreSQL.
* **Fail-Closed Host Resolution:** Cache normalized host lookups in Valkey 9.2 (`routing:host:<hostname>`, `5m` positive TTL, `30s` `__MISS__` TTL, `150ms` `commandTimeout`, synchronous `DEL` on mutations), falling back on miss, timeout, or error to a dedicated `proxy.ts` `pg.Pool` (`max: 3`, `connectionTimeoutMillis: 250`, `idleTimeoutMillis: 10000`) that sheds excess load with `503 Retry-After: 5` while keeping the main `apps/web` pool (`max: 10`) isolated.
* **PostgreSQL 18 Dual-Role RLS Core (`packages/db`):** Ship `tenants`, `domains`, and `tenant_profiles` with `uuidv7()` primary keys, `ENABLE` + `FORCE ROW LEVEL SECURITY`, `NULLIF(current_setting('app.tenant_id', true), '')::uuid`, `withTenant(tenantId, fn)` via transaction-scoped `set_config(..., true)`, `resolve_tenant_by_slug(p_slug)` / `resolve_tenant_by_domain(p_hostname)` (`SECURITY DEFINER`), and an idempotent superuser `db:bootstrap` script provisioning `haatghor` and `haatghor_test` with role timeouts.
* **Next.js 16.5 `'use cache'` Isolation:** Enable `cacheComponents: true`, enforce explicit `tenantId: string` and `tenant:<id>:*` tags with JSON-serializable arguments (`string`/`number` only) via `packages/db/src/service.ts`, and prove zero cross-tenant bleed via a cold-start `next build && next start` 2-tenant + `POST /api/internal/revalidate` test.
* **Code & Test Guardrails:** Pin `next`, `drizzle-orm`, `zod`, and `ioredis` versions across workspaces, wire `tests/` into TypeScript (`tsconfig.test.json`), Vitest (`resolve.conditions: ['react-server']`), and ESLint (`AGENTS.md` prohibitions), and pass real PostgreSQL 18 RLS, concurrency, and composite FK `(tenant_id, ref_id)` tests in `haatghor_test`.

## Non-Goals

* **Deferred to Gate 2 (Merchant Dashboard & Catalog):** Better Auth UI/flows and organization RBAC tables, MinIO/S3 media adapters, and real product/variant/category catalog schemas (no throwaway `products` canary table in production migrations).
* **Deferred to Gate 3 / Gate 4 (Storefront Checkout, Payments & Couriers):** `bd_geo_zones` (Bangladesh districts and thanas), buyer cart/checkout state machines, Manual MFS (Mobile Financial Services), BYOG (Bring Your Own Gateway), and courier adapters.
* **Deferred to Gate 5 (Observability & Workers):** `outbox_events` table, `haatghor_outbox_worker` PostgreSQL role, and BullMQ job relay/consumer pipelines on `apps/worker`.
* **Deferred to Horizontal Scaling:** Distributed Next.js `'use cache'` `cacheHandler` across multiple `apps/web` replicas (Gate 1 assumes a single `apps/web` instance for in-process `'use cache'` invalidation).
* **Deferred to Edge / Ingress:** Per-IP rate limiting and DDoS flood protection (handled by Cloudflare and Traefik at the edge, not in Node.js process memory).

## Critical User Journeys (CUJs)

### CUJ 1: Storefront Visitor Requests Active Tenant Subdomain or Custom Domain
* **Given**: Tenant A (`status = 'active'`) owns slug `jamdani` (`jamdani.localhost:3000` / `jamdani.haatghor.com.bd`) and a verified custom domain (`verified_at IS NOT NULL`), with a `tenant_profiles` row.
* **When**: A buyer requests `https://jamdani.haatghor.com.bd/` or `https://jamdani.example.com/`.
* **Then**: `proxy.ts` normalizes the host, resolves `{ tenantId, slug, status: 'active' }` from Valkey (or `resolve_tenant_by_slug()` / `resolve_tenant_by_domain()` on miss), strips any client `x-haatghor-*`/`x-tenant-*` headers, sets verified request headers, and rewrites to `/hg-internal/sites/<tenantId>` with `Cache-Control: private, no-cache`. The page loads `tenant_profiles` via `'use cache'` (`tenant:<tenantId>:profile`) + `withTenant(tenantId, ...)` + `getTenantProfileByTenantId()` and renders only Tenant A's profile.

### CUJ 2: Suspended Tenant, Unknown/Unverified Host, or External `/hg-internal` Spoof Attempt
* **Given**: Tenant B has `status = 'suspended'`, an unverified custom domain exists with `verified_at IS NULL`, and an attacker sends either a request to `suspended.haatghor.com.bd`, an unverified custom domain `unverified.example.com`, a random host `unknown123.haatghor.com.bd`, or `https://app.haatghor.com.bd/hg-internal/sites/<tenantA-uuid>` with a forged `x-haatghor-tenant-id` header.
* **When**: The request enters `proxy.ts`.
* **Then**: Direct `/hg-internal/*` requests return `404` before host resolution; unknown hosts and unverified custom domains (`verified_at IS NULL`) return `404` (writing `__MISS__` to Valkey for `30s`); suspended tenants rewrite to `/hg-internal/suspended` with HTTP `403` and `Cache-Control: no-store` without reading or leaking `tenant_profiles`.

### CUJ 3: Database Isolation & Concurrency Under `haatghor_app` (`NOBYPASSRLS`)
* **Given**: Real PostgreSQL 18 (`haatghor_test`) has seeded rows for Tenant A and Tenant B in `tenants`, `domains`, `tenant_profiles`, and a test-scoped parent/child fixture with composite FK `(tenant_id, ref_id)`.
* **When**: `haatghor_app` runs queries without `withTenant()`, runs `SELECT *` inside `withTenant(tenantA)`, attempts cross-tenant `INSERT`/`UPDATE`/`DELETE` or cross-tenant composite FK insertion, or runs 20+ concurrent interleaved `withTenant(A)` / `withTenant(B)` transactions (including intentional rollbacks).
* **Then**: Unset or empty `app.tenant_id` returns `0` rows without crashing (`22P02`); Tenant A `SELECT`/`UPDATE`/`DELETE` sees/affects `0` Tenant B rows and cross-tenant `INSERT`/`UPDATE` `WITH CHECK` fails (`42501`); cross-tenant composite FKs fail (`23503`); and pooled connections never leak `app.tenant_id` across transactions.

### CUJ 4: Valkey Outage & Proxy Pool Saturation
* **Given**: Valkey 9.2 is unreachable (`>150ms` command timeout) while concurrent requests hit `apps/web`.
* **When**: Requests arrive at `proxy.ts`.
* **Then**: Valkey calls time out at `150ms` and fall back to the dedicated `proxy.ts` `pg.Pool` (`max: 3`, `connectionTimeoutMillis: 250`). Concurrent requests exceeding the `3`-connection pool timeout fail closed with `503 Service Unavailable` (`Retry-After: 5`), keeping the main `apps/web` pool (`max: 10`) isolated. `/api/health` continues returning `200 OK` without querying Valkey or PostgreSQL.

### CUJ 5: Cold-Start `'use cache'` & Scoped `revalidateTag` Isolation
* **Given**: A compiled `next build && next start` production server is running against PostgreSQL 18 and Valkey 9.2 with Tenant A and Tenant B `tenant_profiles` seeded.
* **When**: Concurrent requests hit Tenant A and Tenant B storefronts on a cold cache, and Tenant A's profile is updated followed by `POST /api/internal/revalidate` on `api.<ROOT_DOMAIN>` (authenticated with `INTERNAL_REVALIDATE_SECRET`) calling `revalidateTag('tenant:<A>:profile', { expire: 0 })`.
* **Then**: Tenant A and Tenant B responses never bleed cached profiles, and invalidating `tenant:<A>:profile` refreshes Tenant A on the next request while Tenant B's cached response remains isolated.

## Technical Plan (Architecture)

### 1. System Boundary & Request Flow

Gate 1 separates request ingress (`apps/web/src/proxy.ts`), cached rendering (`apps/web/src/app/hg-internal/*`), and PostgreSQL 18 tenant enforcement (`packages/db`) so no layer trusts another alone.

```text
Incoming Request (Cloudflare -> Traefik -> apps/web)
  │
  ├─► 1. Path Guard: /hg-internal/* (or /_dev/* in production) ─────────► 404 Not Found
  ├─► 2. Health Bypass: /api/health ───────────────────────────────────► Pass to /api/health (200 OK, no Valkey/DB)
  ├─► 3. Header Sanitization: strip all inbound x-haatghor-* / x-tenant-*
  ├─► 4. Host Normalization: Host (or X-Forwarded-Host if TRUST_PROXY_HEADERS=true)
  │      └─ malformed / multi-value / invalid DNS label / IP literal ──► 400 Bad Request
  │
  ├─► 5. Platform Hosts (<ROOT_DOMAIN>, www, app, api)
  │      ├─ <ROOT_DOMAIN> / www ──► /api/* -> 404; else -> rewrite /hg-internal/marketing/...
  │      ├─ app.<ROOT_DOMAIN>   ──► /api/auth|dashboard/* pass; other /api/* -> 404; else -> /hg-internal/dashboard/...
  │      └─ api.<ROOT_DOMAIN>   ──► /api/* pass; non-/api/* -> 404
  │
  └─► 6. Tenant Host (<slug>.<ROOT_DOMAIN> or custom domain)
         ├─ Valkey L1 (routing:host:<host>, 150ms timeout, 5m TTL / 30s __MISS__)
         │    └─ Miss / Timeout / Error -> Dedicated PG Pool (max: 3, 250ms connect timeout)
         │         └─ Pool timeout / saturation ───────────────────────► 503 (Retry-After: 5)
         ├─ Unknown / Unverified Domain (verified_at IS NULL) ─────────► 404 Not Found
         ├─ Suspended Tenant (status !== 'active')
         │    └─ rewrite /hg-internal/suspended { status: 403, Cache-Control: no-store }
         └─ Active Tenant
              ├─ /api/storefront/* ──► pass through with x-haatghor-tenant-id
              ├─ other /api/*      ──► 404 Not Found
              └─ all other paths   ──► rewrite /hg-internal/sites/[tenantId]/... (Cache-Control: private, no-cache)
```

### 2. Proxy Runtime, Host Normalization & `/hg-internal/suspended` Status Verification

* **Node.js Runtime & Matcher (`apps/web/src/proxy.ts`):** In Next.js `16.5.0`, `proxy.ts` runs on the Node.js runtime by default (`export const runtime` is forbidden and throws). `proxy.ts` must never import `'use cache'`, `cacheLife`, or `cacheTag`. Its `config.matcher` excludes `/_next/static/*`, `/_next/image/*`, `/brand/*`, and `/favicon.ico`.
* **Host Normalization:** Lowercase the selected header (`X-Forwarded-Host` only when `TRUST_PROXY_HEADERS=true`; otherwise `Host`), reject comma-separated multi-value headers, trailing-dot hostnames, and IPv4/IPv6 literals with `400`. Allow `:80` and `:443` in production (or the configured `ROOT_DOMAIN` port locally; reject arbitrary ports). Validate `<slug>` (`3–63` alphanumeric/hyphen chars, non-leading/trailing hyphen) and `RESERVED_SUBDOMAINS` (`www`, `app`, `api`, `admin`, `auth`, `cdn`, `media`, `assets`, `status`, `docs`, `support`, `billing`, `webhooks`, `hg-internal`, `_dev`), and validate custom domains (`<= 253` chars, valid DNS labels) before querying Valkey or PostgreSQL.
* **HTTP `403` on `/hg-internal/suspended`:** Verify HTTP `403` delivery in the Gate 1 `next start` HTTP integration test using `NextResponse.rewrite(url, { status: 403, headers: { "Cache-Control": "no-store" }, request: { headers } })`. If RSC streaming overrides the status code, implement `/hg-internal/suspended` as a Route Handler (`route.ts`) returning `403` HTML with `Cache-Control: no-store`.
* **Internal Route Verification & Edge Cache Guard:** `/hg-internal/sites/[tenantId]` validates that `params.tenantId` is a UUID matching the proxy-verified `x-haatghor-tenant-id` header (`404` on mismatch) and sets `Cache-Control: private, no-cache` on storefront HTML responses so browsers and Cloudflare never cache tenant HTML across hosts or past suspension.

### 3. Valkey 9.2 Cache & Dedicated Proxy Pool

* **Fail-Fast `ioredis` Client:** Configured with `commandTimeout: 150`, `enableOfflineQueue: false`, `maxRetriesPerRequest: 0`, and an `.on("error", ...)` listener logging structured JSON via `console.warn`/`console.error` (conforming to `eslint.config.mjs` `no-console`).
* **Scoped Keys:** All keys use `routing:host:<normalized_host>`. Positive hits cache `{ tenantId, slug, status }` for `5m`; unknown/unverified hosts cache `__MISS__` for `30s`. Tenant suspension, slug change, domain reassignment, or shop creation executes synchronous `DEL routing:host:<hostname>` after DB commit.
* **Dedicated Proxy Pool Isolation:** Parameterize `createDbPool(connectionString, { max, connectionTimeoutMillis, idleTimeoutMillis })` in `packages/db/src/client.ts`. `proxy.ts` uses a `globalThis`-anchored pool (`max: 3`, `connectionTimeoutMillis: 250`, `idleTimeoutMillis: 10000`) to call `resolve_tenant_by_slug()` / `resolve_tenant_by_domain()`, failing closed with `503 Retry-After: 5` if pool acquisition times out or saturates, while keeping the main `apps/web` pool (`max: 10`) isolated.

### 4. PostgreSQL 18 Dual-Role Schema, RLS & `withTenant()`

* **Role & Database Bootstrap (`infra/postgres/init.sql` + `packages/db/scripts/bootstrap.ts`):**
  * `infra/postgres/init.sql` stays minimal for initial Docker container boot.
  * `packages/db/scripts/bootstrap.ts` (`pnpm db:bootstrap`, executed via Node's native TypeScript runner using `DATABASE_ADMIN_URL`) is the idempotent superuser bootstrap creating/updating `haatghor_migrator` (`NOSUPERUSER NOCREATEDB NOCREATEROLE`), `haatghor_app` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`, `statement_timeout = '5000'`, `idle_in_transaction_session_timeout = '10000'`, `lock_timeout = '2000'`), and both `haatghor` and `haatghor_test` databases (`pgcrypto`, `pg_trgm`).
  * Inside **both** `haatghor` and `haatghor_test`, `bootstrap.ts` applies `GRANT USAGE ON SCHEMA public TO haatghor_app` and `ALTER DEFAULT PRIVILEGES FOR ROLE haatghor_migrator IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO haatghor_app` (and `USAGE, SELECT` on sequences), while migrations explicitly `REVOKE INSERT, UPDATE, DELETE ON tenants, domains FROM haatghor_app`.
* **Gate 1 Tables (Drizzle `0.45.4` + Custom SQL for `FORCE ROW LEVEL SECURITY`):**
  1. `tenants`: `id uuid PRIMARY KEY DEFAULT uuidv7()`, `slug text NOT NULL UNIQUE CHECK (...)`, `status text NOT NULL CHECK (status IN ('active', 'suspended'))`, `created_at`, `updated_at`.
  2. `domains`: `id uuid PRIMARY KEY DEFAULT uuidv7()`, `tenant_id uuid NOT NULL REFERENCES tenants(id)`, `hostname text NOT NULL UNIQUE CHECK (hostname = lower(hostname))`, `verified_at timestamptz`, `created_at`, plus `UNIQUE (tenant_id, id)`.
  3. `tenant_profiles`: `id uuid PRIMARY KEY DEFAULT uuidv7()`, `tenant_id uuid NOT NULL UNIQUE REFERENCES tenants(id)`, `display_name text NOT NULL`, `tagline text NOT NULL DEFAULT ''`, `updated_at`, plus `UNIQUE (tenant_id, id)`.
* **RLS, Migrator Boundary & Split `SECURITY DEFINER` Lookups:**
  * Every table enables **both** `ENABLE ROW LEVEL SECURITY` and custom-SQL `ALTER TABLE ... FORCE ROW LEVEL SECURITY`.
  * `haatghor_app` RLS policies use `NULLIF(current_setting('app.tenant_id', true), '')::uuid` in both `USING` and `WITH CHECK`: `tenants` filters on `id = ...`, while `domains` and `tenant_profiles` filter on `tenant_id = ...`.
  * Because `FORCE ROW LEVEL SECURITY` applies even to the table owner (`haatghor_migrator`), `tenants`, `domains`, and `tenant_profiles` include an explicit `PERMISSIVE` `pgPolicy` `TO haatghor_migrator` (`USING (true)`, `WITH CHECK (true)`) for `SECURITY DEFINER` lookups and test/seed operations. `DATABASE_MIGRATOR_URL` is never provided to `apps/web` runtime or exported by `packages/db`.
  * Split host lookup into two index-backed `SECURITY DEFINER` functions owned by `haatghor_migrator` (both `SET search_path = pg_catalog, public`, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO haatghor_app`):
    - `resolve_tenant_by_slug(p_slug text)` — queries `tenants` by normalized `slug`, returning `{ tenant_id, slug, status }`.
    - `resolve_tenant_by_domain(p_hostname text)` — joins `domains` (`verified_at IS NOT NULL`) and `tenants` by normalized `hostname`, returning `{ tenant_id, slug, status }`.
* **`withTenant(tenantId, fn)` & `service.ts` Boundary (`packages/db`):** `withTenant` acquires connections from the default `haatghor_app` pool in `packages/db/src/client.ts` (with an optional `db` override for tests), Zod-validates `tenantId`, tracks active transactions via `AsyncLocalStorage` (reusing matching-tenant transactions and throwing on mismatch), and runs `SELECT set_config('app.tenant_id', $1, true)` inside `db.transaction(...)`. `packages/db/src/service.ts` exports `getTenantProfileByTenantId(tx, tenantId)` so `apps/web` never imports raw Drizzle schema tables directly.
* **Composite FK Verification (`haatghor_test`):** A test-scoped parent/child fixture created by `haatghor_migrator` in `haatghor_test` exercises `UNIQUE (tenant_id, id)` + `FOREIGN KEY (tenant_id, parent_id) REFERENCES parent(tenant_id, id)` + `FORCE ROW LEVEL SECURITY` under `haatghor_app` without adding test-only tables to production migrations.

### 5. Next.js 16.5 `'use cache'` & `POST /api/internal/revalidate` Contract

* `apps/web/next.config.ts` sets `cacheComponents: true`, `partialPrefetching: true`, and `serverExternalPackages: ["ioredis", "pg"]`. Dynamic `headers()`/`params`/DB boundaries under `/hg-internal/*` are wrapped in `<Suspense>` for PPR.
* Cached functions accept `tenantId: string` as an explicit first argument (JSON-serializable `string`/`number` args only — never `bigint`), declare `'use cache'`, call `cacheTag(\`tenant:${tenantId}:${scope}\`)`, and open `withTenant(tenantId, (tx) => getTenantProfileByTenantId(tx, tenantId))` inside the cached body.
* `POST /api/internal/revalidate` (`apps/web/src/app/api/internal/revalidate/route.ts`) is reachable only on `api.<ROOT_DOMAIN>` (`404` on all other hosts), authenticates with `crypto.timingSafeEqual` against `INTERNAL_REVALIDATE_SECRET`, validates `{ tenantId: uuid, scope: 'profile' }` with Zod, and calls `revalidateTag(\`tenant:${tenantId}:${scope}\`, { expire: 0 })` without any `NODE_ENV` backdoor.

## Alternatives Considered

### Alternative A: Wide-Open `SELECT` Policy on `tenants` and `domains` for `haatghor_app`
* **Pros**: Eliminates `SECURITY DEFINER` lookup functions.
* **Cons**: Any SQL/ORM bug in `apps/web` could enumerate all platform tenants and custom domains.
* **Reason for Rejection**: Violates defense-in-depth tenant isolation.

### Alternative B: Throwaway `products` Canary, `outbox_events`, and `bd_geo_zones` in Gate 1
* **Pros**: Exercises parent-child catalog FKs and worker polling early.
* **Cons**: Introduces dead schema (`products` canary) and premature tables/roles (`outbox_events`, `haatghor_outbox_worker`, `bd_geo_zones`) before Gates 2–5 define their contracts.
* **Reason for Rejection**: Keep production migrations scoped to production tables (`tenants`, `domains`, `tenant_profiles`) and verify composite `(tenant_id, ref_id)` FKs in `haatghor_test` via a test-scoped fixture.

### Alternative C: Single `resolve_tenant_by_host(p_host)` SQL Function or Shared `proxy.ts` Pool
* **Pros**: Fewer SQL functions and one `pg.Pool` instance.
* **Cons**: Couples SQL migrations to `ROOT_DOMAIN` (`localhost:3000` vs `haatghor.com.bd`) and lets a Valkey outage + subdomain flood exhaust the `max: 10` transactional pool.
* **Reason for Rejection**: Splitting `resolve_tenant_by_slug` / `resolve_tenant_by_domain` keeps SQL environment-agnostic, and isolating `proxy.ts` onto a `max: 3` pool protects `apps/web` SSR/API traffic.

### Alternative D: Multi-Layer In-Process Circuit Breaker, Local LRU & IP Token Bucket in `proxy.ts`
* **Pros**: Absorbs repeated hits in Node.js memory during a Valkey outage.
* **Cons**: Non-shared across instances, risks serving stale suspended tenants from local memory, and duplicates edge rate-limiting already handled by Cloudflare and Traefik.
* **Reason for Rejection**: Keep `proxy.ts` stateless and simple—fail fast on Valkey (`150ms`) and rely on the dedicated `max: 3` `pg.Pool` (`250ms` connect timeout) to shed excess load with `503`.

## Non-Functional Requirements

* **Security & Failure Modes:**
  * Inbound `x-haatghor-*` and `x-tenant-*` headers are stripped on every request before internal routing.
  * Direct `/hg-internal/*` (and `/_dev/*` in production) requests fail closed with `404`.
  * Unverified custom domains (`verified_at IS NULL`) and unknown hosts fail closed with `404`.
  * Suspended tenants return `403` with `Cache-Control: no-store` and never invoke `withTenant()` against `tenant_profiles`.
  * Excess DB fallback saturating the `max: 3` proxy pool fails closed with `503` (`Retry-After: 5`) without touching the `max: 10` main pool or `/api/health`.
  * Structured JSON telemetry via `console.warn` / `console.error` (compliant with `eslint.config.mjs` `no-console`) logs anomalies, Valkey timeouts, and `503` rejections with `requestId` and normalized `host`.
* **Performance & Rollback:**
  * Target: Valkey cache hits resolve in `<5ms` with a `150ms` command timeout (`enableOfflineQueue: false`, `maxRetriesPerRequest: 0`).
  * `haatghor_app` enforces `statement_timeout = '5000'`, `idle_in_transaction_session_timeout = '10000'`, and `lock_timeout = '2000'`.
  * Drizzle migrations are forward-only; `db:bootstrap` is idempotent and runs as superuser before `drizzle-kit migrate`.

## Detailed Implementation Plan

### Target Files to Create / Modify

#### 1. `infra/postgres/init.sql` (Modify)
* **Type / Scope**: PostgreSQL 18 Container Initialization SQL
* **Proposed Changes**: Keep minimal for initial Docker container boot (`pgcrypto`, `pg_trgm`, `haatghor_migrator`, `haatghor_app` with `statement_timeout`, `idle_in_transaction_session_timeout`, `lock_timeout`), deferring full idempotent role/database/privilege provisioning across both `haatghor` and `haatghor_test` to `pnpm db:bootstrap`.

#### 2. `packages/db/scripts/bootstrap.ts`, `packages/db/drizzle.config.ts`, & `packages/db/package.json` (Create / Modify)
* **Type / Scope**: Idempotent Superuser Bootstrap Script, Drizzle Config & Package Exports
* **Proposed Changes**:
  * Pin `drizzle-orm` (`0.45.4`) and `drizzle-kit` (`0.31.11`), and add `zod` (`3.25.76`) and `server-only` to `packages/db/package.json`.
  * Add explicit subpath exports (`./client`, `./tenant`, `./schema`, `./routing`, `./service`) guarded with `"server-only"`, and add `packages/db/drizzle.config.ts` (`out: "./drizzle"`, `DATABASE_MIGRATOR_URL`) plus `"db:bootstrap"` (executed via Node's native TypeScript runner) and `"db:migrate"` scripts.
  * Implement `packages/db/scripts/bootstrap.ts` connecting via `DATABASE_ADMIN_URL` to idempotently create/update `haatghor_migrator`, `haatghor_app` (with role timeouts), and both `haatghor` and `haatghor_test`, applying `GRANT USAGE ON SCHEMA public TO haatghor_app` and `ALTER DEFAULT PRIVILEGES FOR ROLE haatghor_migrator IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO haatghor_app` (plus sequences) inside both databases.

#### 3. `packages/db/src/schema/tenants.ts`, `domains.ts`, `tenant-profiles.ts`, `rls.ts` (Create)
* **Type / Scope**: Drizzle `0.45.4` Schema & Custom SQL Migration
* **Proposed Changes**:
  * Define `tenants`, `domains`, and `tenant_profiles` (`id`, `tenant_id`, `display_name`, `tagline`, `updated_at`) with `uuidv7()` defaults, `CHECK` constraints (`slug` 3–63 chars, `status IN ('active', 'suspended')`, `hostname = lower(hostname)`), and `UNIQUE (tenant_id, id)` on `domains` and `tenant_profiles`.
  * Define `pgPolicy` rules (`haatghor_app` using `NULLIF(current_setting('app.tenant_id', true), '')::uuid`; `haatghor_migrator` `PERMISSIVE`).
  * Generate initial migration and custom SQL (`ALTER TABLE ... FORCE ROW LEVEL SECURITY`, `REVOKE INSERT, UPDATE, DELETE ON tenants, domains FROM haatghor_app`, and `resolve_tenant_by_slug(p_slug text)` / `resolve_tenant_by_domain(p_hostname text)` `SECURITY DEFINER` functions).

#### 4. `packages/db/src/client.ts`, `tenant.ts`, `routing.ts`, & `service.ts` (Create / Modify)
* **Type / Scope**: Pool Factory, Tenant Transaction Wrapper, Host Lookup & Service Boundary
* **Proposed Changes**:
  * Parameterize `createDbPool(connectionString, { max, connectionTimeoutMillis, idleTimeoutMillis })` in `packages/db/src/client.ts` (defaulting `max: 10`) and export the default `haatghor_app` client/pool.
  * Implement `withTenant<T>(tenantId: string, fn: (tx: DbTx) => Promise<T>, options?: { db?: DbClient }): Promise<T>` in `packages/db/src/tenant.ts`, acquiring connections from the default `haatghor_app` pool (or optional test `db`), Zod-validating `tenantId`, reusing an active `AsyncLocalStorage` transaction on matching `tenantId` (throwing on mismatch), and running `SELECT set_config('app.tenant_id', $1, true)`.
  * Export `resolveTenantBySlug` and `resolveTenantByDomain` in `packages/db/src/routing.ts`, and export `getTenantProfileByTenantId(tx, tenantId)` in `packages/db/src/service.ts`.

#### 5. `packages/shared/src/routing.ts` & `apps/web/src/lib/valkey.ts` (Create)
* **Type / Scope**: Shared Host Constants & Fail-Fast Valkey Client
* **Proposed Changes**: Export `RESERVED_SUBDOMAINS`, `SLUG_REGEX`, `isValidCustomDomain(hostname)`, and `normalizeHost(headers, rootDomain, trustProxyHeaders)` in `@haatghor/shared`. Create `apps/web/src/lib/valkey.ts` (`globalThis`-anchored `ioredis` `5.11.1` client with `commandTimeout: 150`, `enableOfflineQueue: false`, `maxRetriesPerRequest: 0`, `.on("error")`, `routing:host:<hostname>` get/set helpers, and `invalidateHostCache(hostname)`).

#### 6. `apps/web/src/proxy.ts` (Create)
* **Type / Scope**: Next.js `16.5.0` Node.js Request Proxy
* **Proposed Changes**:
  * Reject `/hg-internal/*` (and `/_dev/*` in production) with `404`; pass `/api/health` straight through; strip inbound `x-haatghor-*` / `x-tenant-*` headers.
  * Normalize host (`400` on invalid syntax/IP literal/untrusted port); enforce per-host `/api/*` allowlists (`404` on disallowed API paths).
  * Resolve tenant hosts via Valkey L1 (`150ms` timeout) falling back on miss/error to a `globalThis`-anchored `proxy.ts` pool (`max: 3`, `connectionTimeoutMillis: 250`, `idleTimeoutMillis: 10000`), returning `503 Retry-After: 5` on pool timeout/saturation, `404` on unknown/unverified hosts, `403` rewrite (`/hg-internal/suspended`, `Cache-Control: no-store`) on suspended tenants, or `/hg-internal/sites/[tenantId]` rewrite on active tenants.

#### 7. `apps/web/next.config.ts`, `package.json`, `.env.example`, `src/app/hg-internal/**`, & `src/app/api/internal/revalidate/route.ts` (Create / Modify)
* **Type / Scope**: Next.js `16.5.0` App Router, `'use cache'` Boundary & Internal Revalidation Endpoint
* **Proposed Changes**:
  * Pin `next` (`16.5.0`), `ioredis` (`5.11.1`), and `zod` (`3.25.76`) in `apps/web/package.json` (and `3.25.76` in `packages/shared/package.json`); set `cacheComponents: true`, `partialPrefetching: true`, and `serverExternalPackages: ["ioredis", "pg"]` in `apps/web/next.config.ts`.
  * Add `DATABASE_ADMIN_URL`, `TRUST_PROXY_HEADERS`, and `INTERNAL_REVALIDATE_SECRET` to `.env.example` and `.env.local`.
  * Create `apps/web/src/app/hg-internal/marketing/page.tsx`, `dashboard/page.tsx`, `suspended/page.tsx` (switching to `route.ts` if `next start` streaming overrides `403`), and `sites/[tenantId]/page.tsx` (with `<Suspense>`, verified `x-haatghor-tenant-id` check, `Cache-Control: private, no-cache`, and `'use cache'` `getTenantProfileCached(tenantId: string)` calling `withTenant(tenantId, (tx) => getTenantProfileByTenantId(tx, tenantId))` tagged `tenant:${tenantId}:profile`).
  * Create `apps/web/src/app/api/internal/revalidate/route.ts` (`POST /api/internal/revalidate`, reachable only on `api.<ROOT_DOMAIN>`, `crypto.timingSafeEqual` bearer auth against `INTERNAL_REVALIDATE_SECRET`, Zod `{ tenantId, scope: 'profile' }`, `revalidateTag(..., { expire: 0 })`).

#### 8. `eslint.config.mjs`, `tsconfig.test.json`, `vitest.config.ts`, & Root `package.json` (Create / Modify)
* **Type / Scope**: Lint Guardrails & Test Harness Plumbing
* **Proposed Changes**:
  * Create `tsconfig.test.json` and `vitest.config.ts` (`fileParallelism: false` for DB tests, `resolve.conditions: ['react-server']` for `"server-only"`, asserting `haatghor_test` DB name).
  * Update root `package.json` `"typecheck"` to `"pnpm -r --if-present typecheck && tsc --noEmit -p tsconfig.test.json"` and add `"db:bootstrap": "pnpm --filter @haatghor/db db:bootstrap"`.
  * Update `eslint.config.mjs` to include `tsconfig.test.json` in `projectService`, scope browser vs. Node.js globals per workspace, and ban `unstable_cache`, direct `@haatghor/db/schema/*` imports outside `service.ts`/migrations/tests, raw `ioredis` imports outside `valkey.ts`, and `.skip`/`.only` in tests.

#### 9. `tests/rls/isolation.test.ts` & `tests/cache/use-cache-isolation.test.ts` (Create)
* **Type / Scope**: Real PostgreSQL 18 & Next.js `next start` Acceptance Suites
* **Proposed Changes**:
  * `tests/rls/isolation.test.ts`: Verify `current_user = 'haatghor_app'`, `rolbypassrls = false`, `relrowsecurity = true AND relforcerowsecurity = true`, unset/empty `''` `app.tenant_id` returns `0` rows, cross-tenant `SELECT`/`INSERT`/`UPDATE`/`DELETE` isolation (`0` rows / `42501`), no `app.tenant_id` leaks across 20+ concurrent interleaved `withTenant()` calls and rollbacks, `resolve_tenant_by_slug` / `resolve_tenant_by_domain` (active vs. suspended vs. unverified), and test-scoped parent/child composite FK `(tenant_id, ref_id)` rejection (`23503`).
  * `tests/cache/use-cache-isolation.test.ts`: Build and start the production server (`next build && next start`) against PostgreSQL 18 and Valkey 9.2; verify Tenant A vs. Tenant B cold-start isolation, `POST /api/internal/revalidate` (`api.<ROOT_DOMAIN>` only, `404` on other hosts) + `revalidateTag('tenant:<A>:profile', { expire: 0 })` isolation, `403` + `Cache-Control: no-store` on suspended host, `404` on `/hg-internal/*` and unverified domains, and test the `150ms` Valkey timeout and `503 Retry-After: 5` pool saturation against a real local TCP stall socket (no mocks) while `/api/health` returns `200`.

#### 10. `.github/workflows/ci.yml` (Create)
* **Type / Scope**: GitHub Actions CI Pipeline
* **Proposed Changes**: Configure CI with `postgres:18-alpine` and `valkey:9.2-alpine` service containers, running `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm db:bootstrap`, Drizzle migrations (`haatghor_migrator` targeting `haatghor_test`), and `pnpm test` (targeting `haatghor_test`) on every push and pull request.

### Verification Plan

* **Typecheck**: `pnpm typecheck` (`apps/*`, `packages/*`, and `tests/` via `tsconfig.test.json`) — exit code `0`.
* **Lint**: `pnpm lint` (`eslint .` with `AGENTS.md` prohibition rules) — exit code `0`, zero warnings.
* **Unit + Real PostgreSQL 18 RLS + Next.js `next start` Integration**: `pnpm test` against `haatghor_test` (`postgres:18-alpine`) + `valkey:9.2-alpine` in Docker/WSL 2 and GitHub Actions CI — all cases pass, with no mocks, `.skip`, or `.only`.
* **Build**: `pnpm build` (`next build` with `cacheComponents: true` + existing `apps/worker` Gate 0 stub build; BullMQ worker implementation deferred to Gate 5) — exit code `0`.

--------------------------------------------------------------------------------

*Drafted with EGM*
