# Gate 2: The Merchant Guild (Merchant Auth, Store Onboarding, Catalog & Media Pipeline)

* **Author:** MD. Ahnaf Shahryar Nayem (@asnayem1122)
* **Status:** Proposed
* **Date:** 2026-12-07

## Overview

Gate 2 builds the merchant control plane on `app.<ROOT_DOMAIN>` and the multi-tenant catalog data layer that Gate 3's storefront (`Haatghor Aura`) will render. Merchants sign up and sign in with email and password via Better Auth, provision an immutable store slug backed by `tenants`, `tenant_profiles`, and default Bangladesh `delivery_rules`, manage staff permissions across three roles (`owner`, `manager`, `packer`) with copyable invite links, customize store theme settings and delivery zones, upload verified product and brand images directly to S3-compatible object storage (MinIO locally, Cloudflare R2 in production), and manage flat categories, products, color-swatch variants, single-product volume bundles, and coupons.

Every new tenant-scoped table enforces PostgreSQL 18 `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` under the `NOBYPASSRLS` role `haatghor_app` (using `createTenantRlsPolicies()` for `app.tenant_id` isolation and `tenants_migrator_all` for `haatghor_migrator`), uses `uuidv7()` primary keys, stores money exclusively as integer paisa (`integer` returning JS `number`), and enforces cross-table isolation through composite `(tenant_id, ref_id)` foreign keys inside `withTenant()` (which sets transaction-scoped `app.tenant_id` via `set_config(..., true)`).

## The Problem

Gate 1 locked down `tenants` and `domains` by revoking `INSERT`, `UPDATE`, and `DELETE` from `haatghor_app` and applying `FORCE ROW LEVEL SECURITY` on all tenant tables. That isolation creates four concrete engineering problems when building self-serve merchant onboarding, catalog management, and media uploads:

1. **Provisioning Across a Write-Locked `tenants` Table:** Better Auth's Drizzle adapter manages platform identity and organization tables (`user`, `session`, `account`, `verification`, `organization`, `member`, `invitation`) through the `haatghor_app` pool without `withTenant()`. Self-serve store onboarding must create `tenants` (`status = 'active'`), link Better Auth `organization` (`tenant_id UUID UNIQUE REFERENCES tenants(id)`), and initialize `tenant_profiles` and default `delivery_rules` without granting `haatghor_app` general write access to `tenants`, and without leaving orphaned or squatted `tenants` rows if Better Auth or the Node.js process fails mid-flight.
2. **Enforcing Origin Isolation & Role Boundaries Across Both Auth and Dashboard Routes:** On `app.<ROOT_DOMAIN>`, `proxy.ts` exposes both `/api/auth/*` and `/api/dashboard/*`. Securing only dashboard Server Actions and API routes leaves Better Auth's built-in `/api/auth/organization/*` endpoints open to `manager` or `packer` role escalation, unauthorized org creation, `tenant_id` or `slug` mutation, and org deletion FK failures, while mutating session cookies inside `requireMerchantSession()` during App Router Server Component renders violates Next.js cookie rules.
3. **Direct Browser Media Uploads Without Spoofed Payloads or Cross-Tenant Key Writes:** Proxying image bytes through `apps/web` wastes Node.js memory, whereas raw presigned `PUT` URLs cannot verify real file contents. Uploads must lock to `tenants/<tenantId>/...`, cap at `5 MB`, and verify actual image magic bytes (`headObject` + 64-byte range check for JPEG, PNG, WebP, and `ftypmif1`/`avif` AVIF) before creating `product_media` or `logo_key` references.
4. **Bilingual Bangla/English Catalog Search & Multi-Tenant Integrity:** Bangladesh merchants write mixed English, Bangla, and Banglish titles and aliases. Concatenating long product descriptions into a single `pg_trgm` column dilutes short typo similarity scores, while missing composite foreign keys (`(tenant_id, product_id, variant_id)`) allow cross-product or cross-tenant media attachment.

## Goals

* **Origin-Isolated Merchant Auth & Organization RBAC (`app.<ROOT_DOMAIN>`):** Depend on `better-auth >= 1.7.29` (exact resolved version pinned in `package.json`) with email/password authentication, `HostOnly` session cookies (`useSecureCookies` derived from `BETTER_AUTH_URL`, `crossSubDomainCookies: { enabled: false }` per [DEC-ARCH-05](../DECISIONS.md#dec-arch-05-origin-isolated-auth-boundaries)), `createAccessControl` role enforcement (`owner`, `manager`, `packer`), immutable store slugs and `tenant_id`, disabled org deletion, a copyable `/invite/[invitationId]` flow, and a strictly read-only `requireMerchantSession(allowedRoles)` guard before every `withTenant(tenantId, ...)` call.
* **Lean Store Onboarding Across RLS:** Introduce narrow `SECURITY DEFINER` RPCs owned by `haatghor_migrator` scoped strictly to `tenants` (`provision_tenant_store(p_slug)` with expired unlinked slug reclamation, and `deprovision_unlinked_tenant(p_tenant_id)` compensation), inserting `tenant_profiles` and default `delivery_rules` via `withTenant()` after `organization` linkage without loosening `tenants` or `domains` privileges for `haatghor_app`.
* **Store Appearance, BD Delivery Rules & Cache Synchronization:** Extend `tenant_profiles` (`theme_preset`, `accent_hex`, `logo_key`, `default_locale` alongside Gate 1's `display_name` and `tagline`), add `delivery_rules` (`inside_dhaka`, `sub_dhaka`, `outside_dhaka` flat fees in paisa + optional free-shipping threshold), and decouple onboarding/seeder Valkey `invalidateHostCache()` from content-tag `invalidateTenantCache()` (`revalidateTag` for `profile | catalog | delivery`).
* **Tenant-Isolated Catalog, Pricing & BN/EN Typo Search:** Ship `categories` (flat), `products` (split `search_text` `gin_trgm_ops` + weighted `search_vector` `tsvector('simple', ...)`), `product_variants` (optional `color_hex`, integer paisa pricing, `stock_qty >= 0`), `product_media` (`ON DELETE SET NULL (variant_id)`), `volume_bundles` (single-product quantity tiers where `fixed_paisa` subtracts once off the bundle line total, floored at `0`), and `coupons` (CRUD + pure eligibility validator), all with `uuidv7()`, `FORCE ROW LEVEL SECURITY`, and composite FKs `(tenant_id, ref_id)`.
* **Verified S3/MinIO Media Pipeline & MinIO Dev/CI Parity:** Implement typed `StorageAdapter` (`@aws-sdk/client-s3`), two-step presigned `PUT` + `headObject` + 64-byte magic-byte verification for `product` and `logo` uploads with post-commit S3 cleanup on replacement/deletion, `images: { unoptimized: true }` in `apps/web/next.config.ts` for direct `S3_PUBLIC_BASE_URL` rendering, and MinIO bucket read policy + CORS in `docker-compose.yml` and `.github/workflows/ci.yml`.
* **Seller Dashboard UI & Multi-Tenant Demo Seeder:** Ship a responsive dashboard on `app.<ROOT_DOMAIN>` (Sign Up/In, Onboarding Wizard, Product + Variant Matrix & Swatch Editor, Drag-and-Drop Media Uploader, Delivery Rules & Coupons, Theme Customizer, Staff & Copyable Invites) plus idempotent `pnpm db:seed:demo` (`kalam` and `rodela` with seeded `owner` accounts) verified by real PostgreSQL 18, Valkey 9.2, and MinIO tests.

## Non-Goals

* **Post-Onboarding Slug Renaming:** Store slugs are immutable once provisioned in Gate 2; slug migration and redirect history belong to a future platform-admin workflow.
* **Custom Domain Management UI (`domains`):** Self-serve custom domain linking, DNS TXT verification, and TLS provisioning are deferred to Gate 5.
* **OAuth, External Email & Storefront Buyer Auth:** Social OAuth, external SMTP/email delivery adapters (`sendInvitationEmail` logs invite URLs only), and buyer phone OTP / storefront accounts belong to Gate 3+.
* **Nested Category Trees & Multi-Product Combo Bundles:** `categories` stays strictly flat (no `parent_id` recursion), and `volume_bundles` covers single-product quantity tiers only.
* **Checkout State Machines & Atomic Coupon Redemption:** Cart reservation, order state machines, payment gateways—Cash on Delivery (COD), Manual Mobile Financial Services (MFS), and Bring Your Own Gateway (BYOG)—courier adapters, and atomic `coupons.used_count` increment execute in Gates 3 and 4.
* **Abandoned Upload Reaper:** Cleaning up unconfirmed S3 objects uploaded without completing Step 2 (`confirmMediaUpload`) is deferred to Gate 5's BullMQ worker pipeline.

## Critical User Journeys (CUJs)

### CUJ 1: Merchant Sign-Up & Atomic Store Onboarding
* **Given**: A merchant signs up or signs in on `https://app.<ROOT_DOMAIN>/signup` (either with zero organizations, auto-redirected to `/onboarding`, or an existing merchant creating an additional store with a workspace switcher when belonging to 2+ organizations).
* **When**: They submit store details (`slug: "kalam"`, `display_name: "Kalam Craft"`, `tagline: "Handloom Heritage"`, `theme_preset: "warm-craft"`, `accent_hex: "#9A3412"`, `default_locale: "en"`) and trigger store provisioning.
* **Then**: The server verifies the authenticated session, runs `provision_tenant_store("kalam")` (reclaiming any expired unlinked slug older than 5 minutes and inserting `tenants` with `status = 'active'`), creates the Better Auth `organization` (`tenant_id` linked 1:1) and `owner` membership, inserts `tenant_profiles` and the 3 default `delivery_rules` rows (`7000`, `10000`, `13000` paisa) inside `withTenant(tenantId, ...)`, sets `activeOrganizationId`, and calls `invalidateHostCache("<slug>.<rootHostname>")` (port-stripped) to evict any prior 30-second `__MISS__` entry in Valkey. If `organization` creation or initial `withTenant` setup fails, `deprovision_unlinked_tenant(tenantId)` removes the unlinked store rows before returning an error.

### CUJ 2: RBAC Enforcement, Staff Invites & Cookie Origin Isolation
* **Given**: Tenant A has three members: an `owner`, a `manager`, and a `packer`, each signed in on `app.<ROOT_DOMAIN>`, plus an authenticated Seller B belonging only to Tenant B.
* **When**:
  1. A merchant signs in on `app.<ROOT_DOMAIN>` (auto-activating their sole org via `databaseHooks.session.create.before`).
  2. `owner` invites a teammate on `/staff`, generating a copyable `https://app.<ROOT_DOMAIN>/invite/<invitationId>` link, and the teammate accepts it on `/invite/[invitationId]`.
  3. `packer` attempts to create a product, upload media, or edit delivery rules.
  4. `manager` attempts to invite/remove a staff member via `/api/dashboard/staff` or `/api/auth/organization/invite-member`, or tries to update store `slug` or `tenantId`, or `owner` attempts to delete the organization.
  5. Seller B attempts to mutate Tenant A's product, upload under `tenants/<tenantA>/...`, or send a forged `organizationId` / `tenantId`.
* **Then**: Sign-in emits `HostOnly` (no `Domain=` attribute), `HttpOnly`, `SameSite=Lax` session cookies (`useSecureCookies` derived strictly from `BETTER_AUTH_URL.startsWith("https://")`) so merchant sessions stay isolated from storefront subdomains (`DEC-ARCH-05`). Unauthorized RBAC actions and org deletion/slug/`tenantId` mutations fail closed with `403` (or `404` for cross-tenant lookups), `manager` manages catalog/delivery/theme, and `owner` manages staff invites and all store settings.

### CUJ 3: Two-Step Presigned Media Upload & Magic-Byte Rejection
* **Given**: An `owner` or `manager` of Tenant A opens the product or store-theme editor on `app.<ROOT_DOMAIN>`.
* **When**:
  1. They drop a valid `1.2 MB` WebP image (`purpose: "product"`) or store logo (`purpose: "logo"`), triggering `requestUploadUrl` -> browser `PUT` to MinIO/R2 -> `confirmMediaUpload`.
  2. An attacker or buggy client uploads a `text/plain` file renamed `.png`, a file `> 5 MB`, requests confirmation for a `productId` or `variantId` not owned by `(tenantA, productId)`, replays an already-confirmed `storage_key`, or targets `tenants/<tenantB>/...`.
* **Then**: Valid WebP/AVIF/PNG/JPEG uploads pass `headObject` (`<= 5 MB`) and 64-byte magic-byte verification, verify target `productId` ownership inside `withTenant(tenantA)` before inserting `product_media` (or replacing `tenant_profiles.logo_key` and deleting the superseded logo object post-commit), and render directly via `S3_PUBLIC_BASE_URL`. Spoofed MIME files, oversized objects, and invalid `productId`/`variantId` (`23503`) confirmations delete the S3 object via `storage.deleteObject()` and fail with `400`/`404`; duplicate confirmation (`23505`) returns `409 Conflict` without deleting the already-confirmed object; cross-tenant keys fail immediately with `403`/`400`.

### CUJ 4: Catalog Creation, Bundle Preview & Bangla/English Typo Search
* **Given**: Tenant A (`kalam`) creates category `panjabi` (`পাঞ্জাবি`), product `"Handloom Cotton Panjabi"` (`title_bn: "হ্যান্ডলুম কটন পাঞ্জাবি"`, `search_keywords: "panjabi punjabi eid"`, `category_id` composite FK), two color-swatch variants (`#1E3A8A` Midnight, `#F5F5F4` Ivory) with integer paisa pricing and `stock_qty >= 0`, and a volume bundle (`min_qty: 2, discount_type: 'fixed_paisa', discount_value: 20000`).
* **When**: The catalog and profile are saved (`invalidateTenantCache(tenantA, ["catalog", "profile"])`), and a search runs for `"panjbi"` (typo) or `"পাঞ্জাবি"`.
* **Then**: `word_similarity` over `search_text` (`gin_trgm_ops`, `word_similarity_threshold = 0.35`) + weighted `search_vector` returns `"Handloom Cotton Panjabi"` for Tenant A only; `revalidateTag('tenant:<A>:catalog', { expire: 0 })` and `revalidateTag('tenant:<A>:profile', { expire: 0 })` fire without affecting Tenant B (`rodela`) or unnecessarily evicting Valkey `routing:host:*` entries.

### CUJ 5: Real PostgreSQL 18 RLS, Composite FK & Demo Seeder Verification
* **Given**: `haatghor_test` runs migrations under `haatghor_migrator`, connects runtime tests as `haatghor_app` (`NOBYPASSRLS`), and executes `pnpm db:seed:demo` twice in succession against PostgreSQL 18, Valkey 9.2, and MinIO.
* **When**: Tests attempt unset `app.tenant_id` reads, cross-tenant `SELECT`/`INSERT`/`UPDATE`/`DELETE` across all 7 new tables, cross-tenant composite FK inserts (`23503`), and cross-product `product_media.variant_id` inserts (`23503`).
* **Then**: Unset `app.tenant_id` returns `0` rows, all cross-tenant queries return `0` rows or fail with `42501`/`23503`, cross-product `variant_id` attachment fails with `23503`, and repeated `pnpm db:seed:demo` runs succeed idempotently with `kalam` (`owner@kalam.demo`) and `rodela` (`owner@rodela.demo`) active in PostgreSQL and evicted in Valkey.

## Technical Plan (Architecture)

### 1. System Boundary & Control-Plane Flow

Gate 2 extends `app.<ROOT_DOMAIN>` into a merchant control plane while preserving Gate 1's strict host, cookie, and PostgreSQL isolation boundaries. On `app.<ROOT_DOMAIN>`, `apps/web/src/proxy.ts` already rewrites all non-API paths (`/*`) to `/hg-internal/dashboard/*` while passing `/api/auth/*` and `/api/dashboard/*`.

```text
Merchant Browser (https://app.<ROOT_DOMAIN>)
  │  HostOnly, HttpOnly, SameSite=Lax Better Auth Cookie
  ▼
apps/web/src/proxy.ts (rewrites /* -> /hg-internal/dashboard/*; passes /api/auth/* & /api/dashboard/*)
  │
  ├─► /api/auth/* (Better Auth >= 1.7.29 via @haatghor/db/auth)
  │     ├─ route.ts blocks external POST /api/auth/organization/create -> 403
  │     ├─ beforeCreateOrganization checks server-only provisioning context
  │     ├─ createAccessControl (owner | manager | packer)
  │     ├─ beforeUpdateOrganization blocks slug & tenantId mutations
  │     └─ beforeDeleteOrganization blocks org deletion -> 403
  │
  ├─► Onboarding (/api/dashboard/store/provision)
  │     1. Verify Better Auth session
  │     2. provision_tenant_store(p_slug) [SECURITY DEFINER, haatghor_migrator]
  │          └─ reclaims expired (>5m) unlinked slug -> inserts tenants ('active')
  │     3. auth.api.createOrganization({ tenantId, ... }) + setActiveOrganization
  │     4. withTenant(tenantId, ...) -> inserts tenant_profiles + 3 default delivery_rules
  │          └─ on step 3/4 error -> deprovision_unlinked_tenant(tenantId)
  │     5. invalidateHostCache("<slug>.<rootHostname>")
  │
  ├─► Catalog / Delivery / Theme Mutations (/api/dashboard/* & Server Actions)
  │     1. requireMerchantSession(allowedRoles) [read-only] -> blocks suspended mutations (403)
  │     2. withTenant(tenantId, tx => ...) -> @haatghor/db/service (FORCE RLS, NOBYPASSRLS)
  │     3. invalidateTenantCache(tenantId, ["profile" | "catalog" | "delivery"])
  │          └─ revalidateTag("tenant:<id>:<scope>", { expire: 0 })
  │
  └─► Two-Step Media Upload (@haatghor/storage -> MinIO / R2)
        1. requestUploadUrl(purpose: "product" | "logo") -> presigned PUT (tenants/<id>/...)
        2. Browser PUT directly to S3_ENDPOINT (<= 5 MB, signed Content-Type & Content-Length)
        3. confirmMediaUpload -> headObject + getObjectRange(0..63) magic-byte check
             ├─ 23505 duplicate key -> 409 Conflict (keep S3 object)
             ├─ invalid bytes/size/23503 -> storage.deleteObject(key) + 400/404
             └─ pass -> withTenant(tenantId) insert product_media or swap tenant_profiles.logo_key
```

### 2. Better Auth (`>= 1.7.29`), Origin Isolation & Onboarding RPCs

* **Pinned Package & ESLint Boundary (`@haatghor/db/auth`):** Depend on `better-auth >= 1.7.29` (security floor `>= 1.7.16`) and pin the exact installed version in `packages/db/package.json` and `apps/web/package.json`. Because `eslint.config.mjs` forbids `apps/web` from importing `@haatghor/db/schema`, `packages/db/src/auth.ts` exports the Better Auth Drizzle adapter schema binding (`@haatghor/db/auth`) for `apps/web/src/lib/auth.ts`.
* **Platform Control-Plane Tables:** Better Auth tables (`user`, `session`, `account`, `verification`, `organization`, `member`, `invitation`) use Better Auth's native `text` primary keys for standard Drizzle adapter compatibility and remain RLS-exempt platform tables accessible to `haatghor_app` via `ALTER DEFAULT PRIVILEGES`. `organization` adds `tenant_id uuid NOT NULL UNIQUE REFERENCES tenants(id)`. PostgreSQL FK validation on `organization.tenant_id -> tenants(id)` runs internally as `haatghor_migrator`, which already holds `tenants_migrator_all` under `FORCE ROW LEVEL SECURITY`.
* **Origin-Isolated `HostOnly` Cookies (`DEC-ARCH-05`):** Better Auth initializes with `baseURL = process.env.BETTER_AUTH_URL` (`app.<ROOT_DOMAIN>`), `useSecureCookies: betterAuthUrl.startsWith("https://")` (never branching on `NODE_ENV`, so `next build && next start` works over HTTP locally in CI), and `crossSubDomainCookies: { enabled: false }` so session cookies remain `HostOnly`, `HttpOnly`, and `SameSite=Lax`.
* **RBAC, Org Lockdowns & Read-Only Session Guard:**
  * Better Auth configures `emailAndPassword: { enabled: true }` only (no OAuth or OTP in Gate 2) and `organization({ ac, roles: { owner, manager, packer }, additionalFields: { tenantId: { type: "string", input: false } }, sendInvitationEmail, organizationHooks: { beforeCreateOrganization, beforeUpdateOrganization, beforeDeleteOrganization } })`.
  * **Server-Only Org Creation Gate:** `apps/web/src/app/api/auth/[...all]/route.ts` explicitly rejects direct external `POST /api/auth/organization/create` requests with `403`, and `organizationHooks.beforeCreateOrganization` requires an internal `AsyncLocalStorage` server-provisioning flag set only by `/api/dashboard/store/provision`.
  * **Immutable Org Fields & Disabled Deletion:** `beforeUpdateOrganization` rejects any mutation to `slug` or `tenantId` (`403`), `beforeDeleteOrganization` rejects all org deletions (`403`, preventing `23503` FK failures on `tenants(id)`), and `createAccessControl` (`ac`) mirrors `owner | manager | packer` directly inside `/api/auth/organization/*`.
  * **Sign-In Auto-Activation & Read-Only `requireMerchantSession`:** `databaseHooks.session.create.before` checks `member` for the signing-in user and sets `activeOrganizationId` automatically when they belong to exactly 1 organization. `requireMerchantSession(allowedRoles)` is strictly **read-only** (never mutating cookies during App Router RSC renders): if `activeOrganizationId` is null, it resolves a sole org in-memory for read rendering, redirects 0-org users to `/onboarding`, and redirects multi-org users to a workspace switcher. It also loads `tenants.status` and blocks all mutations with `403` when `status === 'suspended'` (allowing read-only dashboard views with a suspended banner).
  * **Role Matrix:** `owner` (full catalog/store CRUD + copyable staff invites via `/staff` and `/invite/[invitationId]`), `manager` (full catalog/variants/media/bundles/coupons/delivery/profile/theme CRUD; `403` on staff management), `packer` (read-only on catalog/inventory; `403` on all mutations).
* **Lean Provisioning & Compensation RPCs (`haatghor_migrator`, `SECURITY DEFINER`):**
  * `provision_tenant_store(p_slug text) RETURNS uuid`: sets `search_path = pg_catalog, public`, validates `p_slug` against `SLUG_REGEX` and `RESERVED_SUBDOMAINS` (`packages/shared/src/routing.ts`), reclaims any expired unlinked row matching `p_slug` (`DELETE FROM public.tenants t WHERE t.slug = lower(btrim(p_slug)) AND t.created_at <= now() - interval '5 minutes' AND NOT EXISTS (SELECT 1 FROM public.organization o WHERE o.tenant_id = t.id)`), inserts `tenants (slug, status = 'active')`, and returns `tenant_id`.
  * Application code links Better Auth `organization` (`tenant_id`) and then runs `withTenant(tenantId, ...)` to insert `tenant_profiles` and the 3 default `delivery_rules` rows (`inside_dhaka: 7000`, `sub_dhaka: 10000`, `outside_dhaka: 13000` paisa; `free_shipping_threshold_paisa: null`).
  * `deprovision_unlinked_tenant(p_tenant_id uuid) RETURNS void`: sets `search_path = pg_catalog, public` and deletes `delivery_rules`, `tenant_profiles`, and `tenants` for `p_tenant_id` strictly when `NOT EXISTS (SELECT 1 FROM public.organization o WHERE o.tenant_id = p_tenant_id)` AND `created_at > now() - interval '5 minutes'`. Both RPCs have `REVOKE ALL FROM PUBLIC` and `GRANT EXECUTE TO haatghor_app`.

### 3. Drizzle Schema, `FORCE ROW LEVEL SECURITY` & Composite FKs

Every new tenant-scoped table (`delivery_rules`, `categories`, `products`, `product_variants`, `product_media`, `volume_bundles`, `coupons`) defines `id uuid PRIMARY KEY DEFAULT uuidv7()`, `tenant_id uuid NOT NULL REFERENCES tenants(id)`, `...createTenantRlsPolicies(tableName, t.tenantId)`, and custom-SQL `ALTER TABLE ... FORCE ROW LEVEL SECURITY`. All money columns use PostgreSQL `integer` (returning JS `number` consistent with `packages/shared/src/money.ts`), never raw `bigint`.

1. **`tenant_profiles` (Modify):** Keep Gate 1's `display_name` and `tagline` (`text NOT NULL DEFAULT ''`) and add `theme_preset` (`'editorial-minimal' | 'warm-craft' | 'bold-street' | 'beauty-soft'`, default `'editorial-minimal'`), `accent_hex` (`#RRGGBB`, default `'#0F172A'`), `logo_key` (nullable `tenants/<tenantId>/brand/<uuid>.<ext>`), and `default_locale` (`'en' | 'bn'`, default `'en'`). Extend `getTenantProfileByTenantId()` (`packages/db/src/service.ts`) and `CachedTenantProfile` (`apps/web/src/lib/tenant-profile-cache.ts`).
2. **`delivery_rules` (New):** `id`, `tenant_id`, `zone` (`'inside_dhaka' | 'sub_dhaka' | 'outside_dhaka'`, `UNIQUE (tenant_id, zone)`), `fee_paisa` (`>= 0`), `free_shipping_threshold_paisa` (nullable, `>= 0`), `updated_at`.
3. **`categories` (New, Flat):** `id`, `tenant_id`, `slug` (`UNIQUE (tenant_id, slug)`), `name_en`, `name_bn`, `sort_order`, `created_at`, `updated_at`, plus `UNIQUE (tenant_id, id)`.
4. **`products` (New):** `id`, `tenant_id`, `category_id`, `slug` (`UNIQUE (tenant_id, slug)`), `title_en` (required), `title_bn` (optional), `search_keywords`, `description_en`, `description_bn`, `status` (`'draft' | 'active' | 'archived'`), `search_text` (generated), `search_vector` (generated), `created_at`, `updated_at`, `UNIQUE (tenant_id, id)`, and composite FK `(tenant_id, category_id) REFERENCES categories(tenant_id, id) ON DELETE RESTRICT`.
5. **`product_variants` (New):** `id`, `tenant_id`, `product_id`, `sku` (`UNIQUE (tenant_id, sku)`), `title`, `options_json` (optional `color_hex`), `price_paisa` (`>= 0`), `compare_at_paisa` (nullable, `>= price_paisa`), `stock_qty` (`>= 0`), `created_at`, `updated_at`, composite FK `(tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE CASCADE`, `UNIQUE (tenant_id, id)`, and `UNIQUE (tenant_id, product_id, id)`.
6. **`product_media` (New):** `id`, `tenant_id`, `product_id`, `variant_id` (nullable), `storage_key` (`UNIQUE (tenant_id, storage_key)`, prefixed `tenants/<tenantId>/products/<uuid>.<ext>`), `alt_text`, `sort_order` (`>= 0`), `created_at`, composite FK `(tenant_id, product_id) ... ON DELETE CASCADE`, and custom-SQL nullable composite FK `(tenant_id, product_id, variant_id) REFERENCES product_variants(tenant_id, product_id, id) ON DELETE SET NULL (variant_id)` (Drizzle `0.45.4` does not emit column-scoped `ON DELETE SET NULL`).
7. **`volume_bundles` (New):** `id`, `tenant_id`, `product_id`, `min_qty` (`>= 2`), `discount_type` (`'fixed_paisa' | 'percent_bps'`), `discount_value` (`> 0`, `<= 10000` for `percent_bps`), `created_at`, `updated_at`, composite FK `(tenant_id, product_id) ... ON DELETE CASCADE`, `UNIQUE (tenant_id, product_id, min_qty)`. Pricing resolves the highest qualifying tier (`min_qty <= qty`); `fixed_paisa` subtracts once off the bundle line total (floored at `0`).
8. **`coupons` (New):** `id`, `tenant_id`, `code` (uppercase trimmed, `UNIQUE (tenant_id, code)`), `discount_type` (`'fixed_paisa' | 'percent_bps'`), `discount_value`, `max_discount_paisa` (nullable), `min_order_paisa` (`>= 0`), `starts_at`, `expires_at`, `max_uses` (nullable), `used_count` (`>= 0`, `max_uses IS NULL OR used_count <= max_uses`), `is_active`, `created_at`, `updated_at`. Shared `validateCouponEligibility` and `calculateVolumeBundleDiscountPaisa` live in `@haatghor/shared`.

### 4. Bangla/English Typo-Tolerant Search SQL

To keep `pg_trgm` word similarity accurate on 1-2 word typos (`"panjbi"` -> `"Panjabi"`, `"jamdny"` -> `"Jamdani"`) without long descriptions diluting trigram scores, `products` separates `search_text` (`title_en + title_bn + search_keywords`, indexed with `GIN (search_text gin_trgm_ops)`) from `search_vector` (weighted `tsvector('simple', ...)` with `'A'` on titles/keywords and `'B'` on descriptions, indexed with `GIN`). Because PostgreSQL's default `pg_trgm.word_similarity_threshold` (`0.6`) rejects `word_similarity('panjbi', 'Panjabi')` (`0.50`), `searchProducts()` sets transaction-local `SELECT set_config('pg_trgm.word_similarity_threshold', '0.35', true)` inside `withTenant()`. Empty or 1-character queries (`q.trim().length < 2`) bypass `pg_trgm` and return tenant products ordered by `updated_at DESC`.

### 5. Typed Media Storage Adapter (`@haatghor/storage`), MinIO Dev/CI Parity & `next/image`

* **`@haatghor/storage` Package:** Wraps `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` behind `StorageAdapter` (`createPresignedUploadUrl`, `headObject`, `getObjectRange`, `deleteObject`, `getPublicUrl`) configured via `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_FORCE_PATH_STYLE`, and `S3_PUBLIC_BASE_URL`.
* **Two-Step Presigned Upload (`purpose: "product" | "logo"`):**
  1. `POST /api/dashboard/media/presign`: Validates MIME (`image/jpeg | image/png | image/webp | image/avif`) and byte size (`1..5,242,880`), generates `tenants/<tenantId>/(products|brand)/<uuid>.<ext>` using Node's `crypto.randomUUID()`, and returns a 120-second presigned `PUT` URL bound to `Content-Type` and `Content-Length`.
  2. `POST /api/dashboard/media/confirm`: Enforces key prefix `tenants/<tenantId>/`, runs `headObject` (`<= 5,242,880`), reads bytes `0..63` via `getObjectRange` (supporting JPEG, PNG, WebP, and `ftypmif1`/compatible-brand AVIF), and deletes the S3 object + returns `400` on mismatch. For `purpose: "product"`, verifies `productId` ownership inside `withTenant(tenantId)` (deleting S3 object and returning `400`/`404` on missing product or `23503` `variantId` mismatch, while returning `409 Conflict` without deleting S3 on `23505` replay). For `purpose: "logo"`, replaces `tenant_profiles.logo_key` and deletes any previous `logo_key` post-commit. On `DELETE /api/dashboard/media/[id]` or `DELETE /api/dashboard/products/[id]`, captures `storage_key`s inside `withTenant()` before deleting DB rows and performs best-effort `deleteObject()` post-commit.
* **Direct `next/image` & MinIO Parity:** `apps/web/next.config.ts` sets `images: { unoptimized: true }` (removing build-time `S3_PUBLIC_BASE_URL` coupling and `/_next/image` proxying so `<Image>` renders direct `S3_PUBLIC_BASE_URL` URLs). `docker-compose.yml` `minio-init` sets `mc anonymous set download local/haatghor-media` and MinIO `PUT` CORS; `.github/workflows/ci.yml` adds a `minio/minio` service container with identical init.

### 6. Cache Invalidation & Seller Dashboard UI

* **Decoupled Valkey & `'use cache'` Invalidation:** `apps/web/src/lib/valkey.ts` wraps `invalidateHostCache()` in `try/catch` (logging structured warnings on failure) and strips any `:port` from `ROOT_DOMAIN`. `invalidateHostCache()` is called only on onboarding (`__MISS__` eviction) and demo seeding; catalog, delivery, and profile mutations call `invalidateTenantCache(tenantId, scopes)`, which calls ``revalidateTag(`tenant:${tenantId}:${scope}`, { expire: 0 })`` (`profile | catalog | delivery`) without evicting `routing:host:*`. Gate 1's `POST /api/internal/revalidate` endpoint (exposed only on `api.<ROOT_DOMAIN>`, authenticated via `INTERNAL_REVALIDATE_SECRET` with `crypto.timingSafeEqual` for external/CLI/seeder cache invalidation) expands its Zod `scope` schema from `profile` to `z.enum(["profile", "catalog", "delivery"])`.
* **Seller Dashboard UI & Demo Seeder:** All dashboard routes (`<Link>`, `redirect()`, `router.push()`) use public paths (`/signin`, `/signup`, `/onboarding`, `/products`, `/categories`, `/delivery`, `/coupons`, `/settings`, `/staff`, `/invite/[invitationId]`)—never `/hg-internal/dashboard/...`. Because `cacheComponents: true` (PPR) is enabled app-wide, all dynamic Server Components reading `headers()`/`cookies()` (via `requireMerchantSession`) must be wrapped in `<Suspense>` boundaries so `next build` succeeds without PPR build errors. `pnpm db:seed:demo` runs idempotently via `node --conditions=react-server` under `DATABASE_MIGRATOR_URL` (logging via `process.stdout.write`) to seed `kalam` (`owner@kalam.demo`) and `rodela` (`owner@rodela.demo`) with Better Auth user/org/member rows, catalog, variants, bundles, coupons, and delivery rules, and evicts Valkey host entries when `VALKEY_URL` is set.

## Alternatives Considered

### Alternative A: Granting `INSERT`, `UPDATE`, and `DELETE` on `tenants` to `haatghor_app`
* **Pros**: Eliminates `provision_tenant_store(...)` and `deprovision_unlinked_tenant(...)` `SECURITY DEFINER` RPCs.
* **Cons**: Any SQL or ORM bug in `apps/web` could create arbitrary tenants or mutate tenant status/slugs directly.
* **Reason for Rejection**: Weakens Gate 1's defense-in-depth `FORCE ROW LEVEL SECURITY` write-lock on `tenants`.

### Alternative B: Wrapping Better Auth's Drizzle Adapter in an `AsyncLocalStorage` Transaction Proxy
* **Pros**: Runs `provision_tenant_store()` and Better Auth `organization` creation in a single PostgreSQL transaction without compensation.
* **Cons**: Couples onboarding to internal Drizzle/Better Auth adapter call shapes across minor upgrades.
* **Reason for Rejection**: Scoping `provision_tenant_store(p_slug)` strictly to `tenants` with expired unlinked slug reclamation and `deprovision_unlinked_tenant(p_tenant_id)` compensation keeps Better Auth on its standard Drizzle adapter.

### Alternative C: Converting Better Auth Platform Tables to `uuid` Primary Keys
* **Pros**: Uniform `uuid` primary keys across platform and tenant tables.
* **Cons**: Requires custom ID generation overrides across Better Auth core and `organization` plugin tables.
* **Reason for Rejection**: Keeping Better Auth tables on native `text` PKs preserves standard Drizzle adapter compatibility while `organization.tenant_id` (`uuid`) links 1:1 to `tenants(id)`.

### Alternative D: Self-Serve Store Slug Renaming & Nested Category Trees in Gate 2
* **Pros**: Lets merchants rename subdomains and build multi-level category trees from day one.
* **Cons**: Mutable slugs break live `<slug>.<ROOT_DOMAIN>` URLs, caches, and `organization.slug` parity; nested categories add recursive cycle checks and breadcrumbing complexity.
* **Reason for Rejection**: Slugs stay immutable in Gate 2 and `categories` stays strictly flat.

### Alternative E: Proxying Image Uploads/Optimizations Through Next.js or Concatenating Descriptions into `search_text`
* **Pros**: Single-step upload validation in Node.js memory, `/_next/image` resizing, and a single search column.
* **Cons**: Image proxying wastes `apps/web` memory/bandwidth and couples `next build` to `S3_PUBLIC_BASE_URL`; long descriptions dilute `pg_trgm` `word_similarity` scores on 1-2 word typos.
* **Reason for Rejection**: Direct S3 presigned `PUT` + 64-byte magic-byte verification, `images: { unoptimized: true }`, and split `search_text` / weighted `search_vector` avoid both bottlenecks.

## Non-Functional Requirements

* **Security & Privacy:**
  * `app.<ROOT_DOMAIN>` session cookies are `HostOnly`, `HttpOnly`, and `SameSite=Lax`, with `useSecureCookies` derived from `BETTER_AUTH_URL.startsWith("https://")` (`DEC-ARCH-05`).
  * Both Better Auth's `/api/auth/organization/*` endpoints (`POST .../create` blocked `403`, `beforeCreateOrganization` internal-context gated, `createAccessControl`, `beforeUpdateOrganization` blocking `slug`/`tenantId`, `beforeDeleteOrganization` returning `403`) and `/api/dashboard/*` (`requireMerchantSession`) enforce `owner | manager | packer` RBAC before `withTenant()`.
  * All 7 new catalog/delivery/coupon tables enforce `ENABLE ROW LEVEL SECURITY`, `FORCE ROW LEVEL SECURITY`, `NOBYPASSRLS` (`haatghor_app`), and composite `(tenant_id, ref_id)` FKs.
  * Presigned uploads enforce `<= 5 MB`, MIME allowlist, `tenants/<tenantId>/...` prefix, `headObject`, 64-byte magic-byte verification, and `productId` ownership before DB insert.
* **Performance & Latency:**
  * Catalog search uses `GIN (search_text gin_trgm_ops)` and `GIN (search_vector)` with transaction-local `pg_trgm.word_similarity_threshold = '0.35'`.
  * Storefront media is served directly from `S3_PUBLIC_BASE_URL` (MinIO/R2 CDN) without proxying bytes through `apps/web` (`images: { unoptimized: true }`).
  * `invalidateHostCache()` fails open with structured warning logs on transient Valkey failures or timeouts (`150ms`) so onboarding/seeder operations do not fail on cache outages.
* **Rollout & Rollback:**
  * Drizzle migrations (`0002_*` + custom SQL) are forward-only under `haatghor_migrator`; `pnpm db:seed:demo` is idempotent.
  * `S3_*`, `BETTER_AUTH_SECRET`, and `BETTER_AUTH_URL` must be configured in `.env.local` and `.github/workflows/ci.yml` for runtime tests and MinIO integration.

## Detailed Implementation Plan

### Target Files to Create / Modify

#### 1. `packages/storage/**` (Create)
* **Type / Scope**: Typed S3-Compatible Media Storage Adapter Package (`@haatghor/storage`)
* **Proposed Changes**:
  * Create `packages/storage/package.json` (`@haatghor/storage`, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `zod`, `server-only`, `"typecheck": "tsc --noEmit"`), `tsconfig.json`, `src/index.ts`, `src/adapter.ts` (`StorageAdapter` + `S3StorageAdapter`), and `src/magic-bytes.ts` (64-byte range check for JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, WebP `RIFF....WEBP`, and AVIF `ftyp` with `avif`/`avis`/`mif1` compatible brands, plus `tenants/<tenantId>/(products|brand)/<uuid>.<ext>` key builder/validator using `crypto.randomUUID()`).

#### 2. `packages/shared/src/catalog.ts` & `packages/shared/src/index.ts` (Create / Modify)
* **Type / Scope**: Shared Zod Schemas, Pricing & Coupon Eligibility Helpers
* **Proposed Changes**:
  * Export Zod schemas for onboarding, theme presets (`editorial-minimal | warm-craft | bold-street | beauty-soft`), `accent_hex` (`^#[0-9A-Fa-f]{6}$`), `default_locale`, delivery zones, categories, products, variants, volume bundles, coupons, and media presign/confirm payloads.
  * Export `calculateVolumeBundleDiscountPaisa(unitPricePaisa, qty, bundles)` (`fixed_paisa` subtracting once off line total, floored at `0`, highest qualifying `min_qty <= qty`) and `validateCouponEligibility(coupon, subtotalPaisa, now)`.

#### 3. `packages/db/package.json`, `drizzle.config.ts`, `src/schema/**` & `drizzle/0002_*` (Modify / Create)
* **Type / Scope**: Better Auth Tables, Extended `tenant_profiles`, 7 RLS Catalog/Delivery Tables & Custom SQL Migration
* **Proposed Changes**:
  * Add `better-auth` (`>= 1.7.29`, exact pinned version) and `ioredis` (`5.11.1`) and export `./auth` in `packages/db/package.json`; add `"db:seed:demo": "node --conditions=react-server scripts/seed-demo.ts"`.
  * Update `packages/db/drizzle.config.ts` `schema` array to include all 8 new schema files (`auth.ts`, `delivery-rules.ts`, `categories.ts`, `products.ts`, `product-variants.ts`, `product-media.ts`, `volume-bundles.ts`, `coupons.ts`).
  * Create `packages/db/src/schema/auth.ts` (`user`, `session`, `account`, `verification`, `organization` with `tenant_id uuid NOT NULL UNIQUE REFERENCES tenants(id)`, `member`, `invitation`).
  * Extend `packages/db/src/schema/tenant-profiles.ts` (`theme_preset`, `accent_hex`, `logo_key` UUID/brand regex `CHECK`, `default_locale`).
  * Create `delivery-rules.ts`, `categories.ts`, `products.ts`, `product-variants.ts`, `product-media.ts`, `volume-bundles.ts`, and `coupons.ts` (`uuidv7()`, `integer` paisa columns, composite FKs, `CHECK (max_uses IS NULL OR used_count <= max_uses)`, `createTenantRlsPolicies()`).
  * Generate `0002_*` migration + custom SQL adding `ALTER TABLE ... FORCE ROW LEVEL SECURITY`, `(tenant_id, product_id, variant_id) REFERENCES product_variants(tenant_id, product_id, id) ON DELETE SET NULL (variant_id)` on `product_media`, `search_text` + `search_vector` generated columns + GIN indexes, and `provision_tenant_store(p_slug)` / `deprovision_unlinked_tenant(p_tenant_id)` `SECURITY DEFINER` RPCs owned by `haatghor_migrator`.

#### 4. `packages/db/src/auth.ts`, `src/service.ts`, `src/index.ts` & `scripts/seed-demo.ts` (Create / Modify)
* **Type / Scope**: Better Auth Adapter Boundary, Catalog/Store Service Layer & Idempotent Demo Seeder
* **Proposed Changes**:
  * Export pre-bound Drizzle adapter helper from `packages/db/src/auth.ts` (`@haatghor/db/auth`).
  * Extend `packages/db/src/service.ts` (and re-exports in `src/index.ts`) with `provisionTenantStore()`, `deprovisionUnlinkedTenant()`, `getTenantStatusById()`, `getTenantProfileByTenantId()` (updated projection), `updateTenantProfile()` (returning previous `logo_key`), delivery rules CRUD, categories/products/variants/media/bundles/coupons CRUD (returning deleted `storage_key`s on product/media removal), and `searchProducts()` (`pg_trgm.word_similarity_threshold = '0.35'`; `q.trim().length < 2` fallback to `updated_at DESC`).
  * Create `packages/db/scripts/seed-demo.ts` and wire `"db:seed:demo"` in root `package.json`: idempotently seed `kalam` (`owner@kalam.demo`) and `rodela` (`owner@rodela.demo`) with Better Auth user/account/organization/member rows, categories, products, swatch variants, bundles, coupons, and delivery rules, logging via `process.stdout.write` and evicting Valkey `routing:host:*` entries when `VALKEY_URL` is configured.

#### 5. `apps/web/package.json`, `next.config.ts`, `src/lib/**` & `src/app/api/**` (Modify / Create)
* **Type / Scope**: Better Auth Server, Read-Only Guard, Cache Invalidation, Storage & Dashboard APIs
* **Proposed Changes**:
  * Pin `better-auth` (`>= 1.7.29`) and add `@haatghor/storage` in `apps/web/package.json`.
  * Update `apps/web/next.config.ts` with `images: { unoptimized: true }` and add `"@haatghor/storage"` to `transpilePackages`.
  * Create `apps/web/src/lib/auth.ts` (Drizzle adapter via `@haatghor/db/auth`, `useSecureCookies` from `BETTER_AUTH_URL`, `crossSubDomainCookies: { enabled: false }`, `createAccessControl`, `additionalFields.tenantId.input: false`, `beforeCreateOrganization` ALS server gate, `beforeUpdateOrganization` blocking `slug`/`tenantId`, `beforeDeleteOrganization` blocking `403`, `databaseHooks.session.create.before` sole-org auto-activation, structured-log `sendInvitationEmail`) and `apps/web/src/lib/merchant-session.ts` (read-only `requireMerchantSession(allowedRoles)` checking `tenants.status`).
  * Update `apps/web/src/lib/valkey.ts` (port-stripped non-throwing `invalidateHostCache()`), `apps/web/src/lib/tenant-profile-cache.ts` (extended fields), `apps/web/src/lib/cache-invalidation.ts` (`invalidateTenantCache()` calling `revalidateTag` only), and `apps/web/src/app/api/internal/revalidate/route.ts` (`profile | catalog | delivery`).
  * Update `apps/web/src/app/api/auth/[...all]/route.ts` (rejecting external `POST /api/auth/organization/create` with `403`) and create `/api/dashboard/**` routes:
    * `POST /api/dashboard/store/provision` (authenticated user)
    * `GET` / `PATCH /api/dashboard/store/profile` (`GET`: `owner | manager | packer`; `PATCH`: `owner | manager`)
    * `GET` / `PUT /api/dashboard/delivery` (`GET`: `owner | manager | packer`; `PUT`: `owner | manager`)
    * `GET` / `POST /api/dashboard/categories` & `PATCH` / `DELETE /api/dashboard/categories/[id]` (`GET`: all; mutations: `owner | manager`)
    * `GET` / `POST /api/dashboard/products` & `GET` / `PATCH` / `DELETE /api/dashboard/products/[id]` (`GET`: all; mutations: `owner | manager`)
    * `POST /api/dashboard/media/presign`, `POST /api/dashboard/media/confirm`, `DELETE /api/dashboard/media/[id]` (`owner | manager`)
    * `POST /api/dashboard/bundles` & `PATCH` / `DELETE /api/dashboard/bundles/[id]` (`owner | manager`)
    * `GET` / `POST /api/dashboard/coupons` & `PATCH` / `DELETE /api/dashboard/coupons/[id]` (`GET`: all; mutations: `owner | manager`)
    * `GET` / `POST /api/dashboard/staff` & `DELETE /api/dashboard/staff/[memberId]` (`owner` only)

#### 6. `apps/web/src/app/hg-internal/dashboard/**` (Modify / Create)
* **Type / Scope**: Seller Dashboard UI (`app.<ROOT_DOMAIN>`)
* **Proposed Changes**:
  * Build responsive dashboard pages using public route paths (`/signin`, `/signup`, `/onboarding`, `/`, `/products`, `/products/[id]`, `/categories`, `/delivery`, `/coupons`, `/settings`, `/staff`, `/invite/[invitationId]`), wrapping all dynamic Server Components that read `headers()`/`cookies()` (via `requireMerchantSession`) in `<Suspense>` boundaries for `cacheComponents: true` (PPR) compatibility: auth screens, store onboarding wizard, org switcher, suspended-store banner, product + variant matrix & `color_hex` swatch editor, drag-and-drop media uploader, volume bundle & coupon editors, delivery zone fees, theme customizer, and copyable staff invite flow.

#### 7. `docker-compose.yml`, `.env.example`, `eslint.config.mjs` & `.github/workflows/ci.yml` (Modify)
* **Type / Scope**: MinIO Bucket/CORS Init, Env Contract, Lint Rules & CI Pipeline
* **Proposed Changes**:
  * Update `docker-compose.yml` `minio-init` for anonymous bucket read + `PUT` CORS from `app.<ROOT_DOMAIN>`.
  * Update `.env.example` with `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `S3_REGION`, `S3_FORCE_PATH_STYLE`, and `S3_PUBLIC_BASE_URL`.
  * Update `eslint.config.mjs` to allow `ioredis` in `packages/db/scripts/seed-demo.ts` (or keep `valkey.ts` + seeder isolated) and enforce `@haatghor/storage` / `@haatghor/db/auth` boundaries.
  * Update `.github/workflows/ci.yml` to add `minio/minio` service container, bucket/CORS init, all `S3_*` (`S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_FORCE_PATH_STYLE`, `S3_PUBLIC_BASE_URL`) and `BETTER_AUTH_*` env vars, and `pnpm db:seed:demo` idempotency check.

#### 8. `tests/**` (Create / Modify)
* **Type / Scope**: Real PG 18 RLS, Composite FK, Better Auth RBAC, Media & Search Tests
* **Proposed Changes**:
  * `tests/rls/catalog-isolation.test.ts`: RLS isolation across all 7 new tables, cross-tenant composite FK `23503`, cross-product `product_media.variant_id` `23503` + `ON DELETE SET NULL (variant_id)`, and `organization.tenant_id` FK under `FORCE ROW LEVEL SECURITY`.
  * `tests/search/bn-en-search.test.ts`: `pg_trgm` (`word_similarity_threshold = 0.35`) + `tsvector` tests (`"panjbi"` -> `"Panjabi"` / `"পাঞ্জাবি"`, `"jamdny"` -> `"Jamdani"`, and `< 2` char fallback).
  * `tests/auth/merchant-rbac.test.ts`: Spawned `next start` HTTP tests for `HostOnly` cookies, `owner | manager | packer` RBAC (`403` on `/api/auth/organization/*` & `/api/dashboard/*`), copyable `/invite/[invitationId]` acceptance, suspended-tenant mutation `403`, slug/`tenantId` immutability, onboarding `deprovision_unlinked_tenant` + expired slug reclaim, and cross-tenant `403`/`404`.
  * `tests/storage/media-pipeline.test.ts`: Real MinIO presigned `PUT`, `headObject`, 64-byte magic-byte acceptance/rejection (including `ftypmif1` AVIF) + auto-delete, `> 5 MB` rejection, `productId`/`variantId` ownership check, `409` duplicate replay, post-commit S3 cleanup on logo/product deletion, and cross-tenant key prefix rejection.
  * `tests/unit/pricing-and-coupons.test.ts`: `volume_bundles` (`fixed_paisa` off line total, `percent_bps`, highest qualifying tier) and `validateCouponEligibility` unit tests.

### Verification Plan

* **Typecheck**: `pnpm typecheck` (`apps/*`, `packages/*`, and `tests/`) — exit code `0`.
* **Lint**: `pnpm lint` (`eslint .` enforcing `AGENTS.md` prohibitions) — exit code `0`, zero warnings.
* **Database Bootstrap & Migrate**: `pnpm db:bootstrap` and `pnpm --filter @haatghor/db db:migrate` (under `DATABASE_MIGRATOR_URL` targeting `haatghor_test`) — exit code `0`.
* **Real PG 18 + Valkey 9.2 + MinIO Suite**: `pnpm test` against `haatghor_test`, Valkey, and MinIO (including spawned `next start` HTTP auth/RBAC tests) — all unit, RLS, composite FK, search, RBAC, and media pipeline tests pass with zero mocks, `.skip`, or `.only`.
* **Idempotent Seeder**: `pnpm db:seed:demo` executed twice back-to-back exits `0` with `kalam` and `rodela` active in PostgreSQL and evicted in Valkey.
* **Build**: `pnpm build` (`next build` with `cacheComponents: true` + Gate 0 `apps/worker` BullMQ stub) — exit code `0`.

--------------------------------------------------------------------------------

*Drafted with EGM*
