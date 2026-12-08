# Gate 3: Haatghor Aura (Bilingual Storefront, Swatch PDP, Cart & Guest COD Checkout)

* **Author:** MD. Ahnaf Shahryar Nayem (@asnayem1122)
* **Status:** Approved
* **Date:** 2026-12-08

## Overview

Gate 3 (**Haatghor Aura**) builds the buyer-facing multi-tenant storefront on `<slug>.<ROOT_DOMAIN>` and verified custom domains over Gate 1's proxy and Row-Level Security (RLS) core ([01-multi-tenant-rls.md](./01-multi-tenant-rls.md)) and Gate 2's merchant catalog ([02-merchant-guild.md](./02-merchant-guild.md)). Buyers browse shops rendered in each merchant's configured theme preset (`editorial-minimal`, `warm-craft`, `bold-street`, or `beauty-soft`), contrast-safe accent color, logo, and default locale (`en` or `bn`), switch between English and বাংলা without a full-page reload or SSR/client locale mismatch, and search products with Bangla/English typo tolerance. On Product Detail Pages (PDPs), buyers inspect color-swatch galleries, live uncached variant stock, and single-product volume bundle tiers; in the tenant-isolated cart and checkout, they estimate Bangladesh (BD) delivery fees (`inside_dhaka`, `sub_dhaka`, `outside_dhaka`), validate coupon codes, and place concurrency-safe Guest Cash on Delivery (COD) orders backed by PostgreSQL 18 `FORCE ROW LEVEL SECURITY`.

## The Problem

Gate 1 established tenant routing and `'use cache'` isolation for `tenant_profiles`, and Gate 2 built the merchant control plane and catalog tables (`delivery_rules`, `categories`, `products`, `product_variants`, `product_media`, `volume_bundles`, `coupons`). Delivering a multi-tenant storefront over that foundation exposes five architectural problems:

1. **Separating Cached Catalog Reads From Live Stock Under Next.js 16.5 Partial Prerendering (PPR):** `apps/web/next.config.ts` enables `cacheComponents: true` and `partialPrefetching: true`, while [DEC-ARCH-07](../DECISIONS.md#dec-arch-07-cache-isolation--composite-foreign-keys) forbids caching live stock or Personally Identifiable Information (PII). Caching `product_variants.stock_qty` inside `tenant:<id>:catalog` serves stale inventory during concurrent checkouts, whereas placing `cookies()` inside a layout `<Suspense>` wrapper around `{children}` forces every storefront route into dynamic rendering behind a skeleton.
2. **Bilingual Switching Without `RootLayout` Dynamic Rendering or Offline Font Failures:** `apps/web/src/app/layout.tsx` hardcodes `<html lang="en">` and performs no `headers()` or `cookies()` reads. Reading a buyer's `hg_locale` cookie in `RootLayout` would opt every platform route into dynamic rendering, while `next/font/google` adds a build-time network dependency that fails offline Docker/CI builds. Additionally, `formatBdtFromPaisa()` in `packages/shared/src/money.ts` currently formats only `"en-BD"` digits.
3. **Origin-Isolated Carts Without Anonymous DB Write Amplification or Tampered Totals:** Persisting anonymous shopper carts in PostgreSQL creates unauthenticated write load from crawlers, whereas pure `localStorage` carts cannot be trusted for prices, bundle tiers, coupon rules, delivery fees, or stock availability and cause Cumulative Layout Shift (CLS) on hydration if SSR and client snapshots diverge.
4. **Preventing Coupon Enumeration & Receipt PII Leaks Without Buyer Accounts:** Guest COD buyers need immediate post-checkout receipts while merchants run private or usage-capped coupons. Sequential order numbers leak store volume, exposing `used_count` or `max_uses` enables coupon budget probing, and one-way hashing of `receipt_token` without deterministic re-derivation breaks idempotent 4G retries after commit.
5. **Race-Free Stock, Coupon & Idempotency Handling Under Concurrent Checkouts:** Under PostgreSQL's default `READ COMMITTED` isolation, concurrent retries sharing an `idempotency_key` can miss an uncommitted `orders` row, block on `UPDATE product_variants`, and fail with `409 INSUFFICIENT_STOCK` once the first request commits the last unit (`stock_qty = 0`), while competing buyers racing for overlapping variants or a `max_uses = 1` coupon risk deadlocks (`40P01`) or over-redemption without deterministic locking and atomic updates.

## Goals

* **Six-Route Bilingual Storefront Under Gate 1's `/hg-internal/sites/[tenantId]` Boundary:** Serve `/`, `/catalog` (`?category=&q=`), `/products/[slug]`, `/cart`, `/checkout`, and `/orders/[orderNumber]` under `/hg-internal/sites/[tenantId]/[localePref]/**` using public `<Link>`/`redirect()` paths while verifying `x-haatghor-tenant-id` and `localePref` on both layout and child pages.
* **Static-PPR Theme & Bilingual System (`EN` / `বাংলা`):** Map the `HostOnly`, `SameSite=Lax` `hg_locale` cookie in `apps/web/src/proxy.ts` to bounded `[localePref]` (`"default" | "en" | "bn"`) so `RootLayout` remains static and the themed storefront shell, `accent_hex` contrast tokens, and hero remain in the static PPR shell. Render missing Bangla fields via `en` fallback, extend `formatBdtFromPaisa(paisa, locale)` for Bengali numerals (`৳1,250` / `৳১,২৫০`), and avoid external font fetches to support the [DEC-ARCH-06](../DECISIONS.md#dec-arch-06-enforced-storefront-performance-budget--honest-ux) budget.
* **PPR Split Between `'use cache'` Catalog Summaries and Uncached Live Stock (`DEC-ARCH-07`):** Cache tenant profiles (`tenant:<id>:profile` with credential-free `getPublicMediaUrl()`), slim active catalog summaries and PDP details (`tenant:<id>:catalog`, omitting `stockQty`), and delivery rules (`tenant:<id>:delivery`), while streaming live PDP `stock_qty` inside a fixed-height `<Suspense>` badge and keeping `?q=` typo search uncached (`q <= 100`).
* **Tenant-Isolated Cart, Authoritative Quote & BD Delivery Estimator:** Persist client carts in `localStorage` (`hg_cart:v1:${tenantId}`) via `useSyncExternalStore` (with a frozen SSR snapshot to prevent cart hydration layout shift), bound requests to `<= 50` deduplicated variants (`1..99` qty), and compute server quotes via `POST /api/storefront/cart/quote` (`200` with per-line availability status and embedded anti-enumeration coupon evaluation).
* **Concurrency-Safe Guest COD Checkout (`orders` & `order_items`):** Add `orders` and `order_items` (`uuidv7()`, `ENABLE` + `FORCE ROW LEVEL SECURITY`, composite foreign keys with column-scoped `ON DELETE SET NULL`, `UNIQUE (tenant_id, id)` on `coupons`), serialize identical `(tenantId, idempotencyKey)` retries with `pg_advisory_xact_lock`, batch-decrement variant stock in `variantId ASC` order with inline `products.status = 'active'` checks, update `coupons.used_count` at transaction end, and protect `/orders/[orderNumber]` with Hashed Message Authentication Code (HMAC) `receipt_token` verification and strict no-cache/no-referrer headers.
* **End-to-End Verification (`pnpm test` + `pnpm test:e2e`):** Verify PostgreSQL 18 RLS isolation, `ON DELETE SET NULL` history retention, concurrent stock/coupon/idempotency races, cold-start 2-tenant `'use cache'` isolation, and Playwright mobile + desktop flows (`@playwright/test@1.65.2`, Chromium-only in CI) with zero console errors.

## Non-Goals

* **Altering Gate 1 Rewrite Paths or API Allowlist:** Storefront internal rewrites remain under `/hg-internal/sites/[tenantId]/...` (extended only with the internal `[localePref]` segment; no `/hg-internal/store/[tenantSlug]`), and storefront APIs standardize on `/api/storefront/*` (`apps/web/src/proxy.ts` API allowlist unchanged).
* **Non-COD Payments & Courier Dispatch (Gate 4):** Manual Mobile Financial Services (MFS: bKash/Nagad TxID verification), Bring Your Own Gateway (BYOG) flows, courier adapters (Pathao/Steadfast/RedX), and merchant `/orders` fulfillment screens belong to Gate 4 (`payment_method` stays `'cod'` in Gate 3).
* **Storefront Buyer Auth & Account Order History (Gate 4+):** Checkout is guest-only in Gate 3; buyer phone OTP login and buyer account order history are deferred.
* **Async Outbox Workers & Upload Image Transcoding (Gate 5):** Order SMS/email alerts (`outbox_events` / BullMQ) and upload-time WebP transcoding or CDN resizing belong to Gate 5.
* **Cross-Variant Volume Bundles & Media Seed Fixtures:** `volume_bundles` apply per variant line (`calculateVolumeBundleDiscountPaisa()`), and `packages/db/scripts/seed-demo.ts` stays media-free to exercise placeholder fallbacks while MinIO image rendering is verified in integration/E2E tests.

## Critical User Journeys (CUJs)

### CUJ 1: Storefront Discovery, Theme Isolation & `EN` / `বাংলা` Switching
* **Given**: Active tenants `kalam` (`theme_preset: "warm-craft"`, `accent_hex: "#9A3412"`, `default_locale: "en"`) and `rodela` (`theme_preset: "beauty-soft"`, `accent_hex: "#BE185D"`, `default_locale: "bn"`) exist in PostgreSQL 18 with active categories, products, and delivery rules.
* **When**: A buyer visits `http://kalam.localhost:3000/` and `http://rodela.localhost:3000/`, switches language to `বাংলা` on `kalam` (`POST /api/storefront/locale`), filters by category on `/catalog?category=panjabi`, and submits a typo search (`"panjbi"` or `"পাঞ্জাবি"`).
* **Then**: Each storefront renders only its own `tenant_profiles` theme, contrast-safe accent foreground, and active catalog under `'use cache'` (`tenant:<id>:profile|catalog`) with zero cross-tenant bleed. `kalam` stores `hg_locale=bn` in a `HostOnly`, `SameSite=Lax` cookie without affecting `rodela`, renders `৳` prices in Bengali numerals (`bn-BD`), falls back to `en` when `bn` fields are empty, and `searchActiveStorefrontCatalog()` returns matching active products without caching arbitrary typo queries.

### CUJ 2: Swatch-Synced PDP, Live Uncached Stock Island & Volume Bundle Selection
* **Given**: A product has multiple `product_variants` (with `options_json.color_hex`, distinct prices, and live `stock_qty`), product-level and variant-specific `product_media`, and a `volume_bundles` tier (`min_qty: 2, discount_type: 'fixed_paisa', discount_value: 20000`).
* **When**: A buyer opens `/products/[slug]`, clicks a color swatch, selects quantity `2`, and a concurrent order or dashboard edit reduces that variant's `stock_qty` to `1` or `0` without calling `revalidateTag`.
* **Then**: Product metadata, media gallery, swatch options, and bundle tier chips render from `tenant:<id>:catalog` while the live variant stock (`In Stock`, `Only N left`, `Out of Stock`) streams inside an uncached `<Suspense>` badge ([DEC-ARCH-07](../DECISIONS.md#dec-arch-07-cache-isolation--composite-foreign-keys)) into client buy-box state. Selecting quantity `2` previews the bundle savings (`calculateVolumeBundleDiscountPaisa()`), and reloading the PDP shows the updated live `stock_qty` immediately.

### CUJ 3: Tenant-Isolated Cart, Server Quote, Coupon Validation & BD Delivery Estimator
* **Given**: A buyer adds items to `kalam`'s cart (`hg_cart:v1:<kalamTenantId>`) and also visits `rodela`.
* **When**: On `kalam`'s `/cart`, the buyer changes the delivery zone (`inside_dhaka`, `sub_dhaka`, or `outside_dhaka`), tests an invalid/expired/exhausted coupon, tests an active coupon below `min_order_paisa`, and then increases quantity to qualify for both the coupon and free shipping.
* **Then**: `rodela`'s cart remains empty (`0` items). `POST /api/storefront/cart/quote` returns HTTP `200` with per-line availability status (`"available" | "insufficient_stock" | "unavailable"`), `availableStockQty`, `effectiveQty` (clamped to live stock for in-stock lines), `canCheckout`, server-side pricing waterfall totals (`rawSubtotal -> bundleDiscount -> netMerchandise -> couponDiscount -> discountedMerchandise -> freeShipping`), `coupon.status: "INVALID_OR_UNAVAILABLE"` for non-redeemable codes without leaking usage counts, `coupon.status: "MIN_ORDER_NOT_MET"` (`minOrderPaisa`) only for active redeemable codes, and updated BD delivery fee and free-shipping progress from `tenant:<id>:delivery`.

### CUJ 4: Idempotent, Concurrency-Safe Guest COD Checkout & Token-Guarded Receipt
* **Given**: Variant `V1` has `stock_qty = 1`, and coupon `EID10` has `max_uses = 1, used_count = 0`.
* **When**: Two concurrent `POST /api/storefront/checkout/cod` requests race for `V1` (or `EID10`), the winning buyer's browser concurrently retries with the same `idempotency_key` and payload (4G reconnect), and a third caller requests `/orders/[orderNumber]` with a missing or invalid `?token=`.
* **Then**: Exactly one checkout commits (`201 Created`, creating `orders` + `order_items` snapshots inside `withTenant()` with `payment_method = 'cod'`, `payment_status = 'unpaid'`, `order_status = 'pending'`, `stock_qty = 0`, `used_count = 1`), and the competing buyer fails with HTTP `409` (`INSUFFICIENT_STOCK` or `INVALID_OR_UNAVAILABLE`), preventing negative stock or over-redemption. Replaying the winning `idempotency_key` (whether concurrent or sequential) with matching `payload_hash` returns `200` with the original order and re-derived `receipt_token` without double-decrementing stock (`409 IDEMPOTENCY_CONFLICT` when `payload_hash` differs). `/orders/[orderNumber]` returns `404` unless `?token=` passes `verifyReceiptToken()` (`Cache-Control: no-store, private`, `Referrer-Policy: no-referrer`, `noindex`).

## Technical Plan (Architecture)

### 1. System Boundary, Proxy-Segmented `[localePref]` & HTTP Headers

Gate 3 extends [apps/web/src/proxy.ts](file:///d:/Code/Haatghor/apps/web/src/proxy.ts) header/locale routing while preserving Gate 1's `/hg-internal/sites/[tenantId]` prefix and `/api/storefront/*` allowlist (`isAllowedStorefrontApiPath` remains `/api/storefront` and `/api/storefront/*` only).

```text
Buyer Request (<slug>.<ROOT_DOMAIN> or verified custom domain)
  │
  ▼
apps/web/src/proxy.ts (normalizes host -> active tenantId; maps hg_locale cookie -> "default" | "en" | "bn")
  ├─► /api/storefront/* ──► pass through with x-haatghor-surface: storefront, x-haatghor-tenant-id
  │     └─ Handler asserts x-haatghor-surface === "storefront" & UUID x-haatghor-tenant-id (404 otherwise)
  │
  ├─► /orders, /orders/* ──► rewrite /hg-internal/sites/[tenantId]/[localePref]/orders/...
  │     └─ proxy.ts sets Cache-Control: no-store, private + Referrer-Policy: no-referrer
  │     └─ page.tsx generateMetadata sets robots: { index: false, follow: false }, referrer: "no-referrer"
  │
  └─► /, /catalog, /products/[slug], /cart, /checkout (and unmatched paths -> Next.js 404)
        └─ rewrite /hg-internal/sites/[tenantId]/[localePref]/... (Cache-Control: private, no-cache)
              └─ layout.tsx + page.tsx call requireActiveStorefrontContext(tenantId, localePref) -> 404 on mismatch
```

* **Parallel Layout/Page Guard (`requireActiveStorefrontContext`):** Because Next.js App Router executes layout and child pages concurrently, a helper wrapped in React `cache()` validates resolved `tenantId` (UUID matching `x-haatghor-tenant-id`) and `localePref` (`"default" | "en" | "bn"`), calling `notFound()` on mismatch before any database query.
* **Receipt HTTP Headers vs. Metadata:** `apps/web/src/proxy.ts` sets `Cache-Control: no-store, private` and `Referrer-Policy: no-referrer` on storefront `/orders` and `/orders/*` responses, and `orders/[orderNumber]/route.ts` implements a non-streaming Route Handler returning a true HTTP `404` on missing/invalid `?token=` (avoiding Next.js 16.5 `<Suspense>` `200` status streaming) along with `Cache-Control: no-store, private`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex, nofollow`, and `<meta name="robots" content="noindex, nofollow">`.
* **Public Storefront Links:** All `<Link>`, `router.push()`, and `redirect()` targets use public paths (`/`, `/catalog`, `/products/[slug]`, `/cart`, `/checkout`, `/orders/[orderNumber]`), never `/hg-internal/sites/...`.

### 2. Next.js 16.5 `'use cache'` & PPR Boundary (`DEC-ARCH-07`)

`apps/web/next.config.ts` enables `cacheComponents: true` and `partialPrefetching: true`. Moving `hg_locale` inspection into `proxy.ts` keeps `RootLayout` (`<html lang="en">`) static and keeps the storefront shell inside the static PPR shell:

* **Static PPR Storefront Shell:** `[tenantId]/[localePref]/layout.tsx` wraps `<StorefrontShell>` in `<Suspense fallback={<StorefrontShellFallback />}>` (required by Next.js 16.5 `cacheComponents: true` when awaiting dynamic `params` without build-time `generateStaticParams`), rendering the themed wrapper (`lang={effectiveLocale}`, `--hg-accent`, `--hg-accent-fg`), header, footer, and `{children}` directly from `'use cache'` (`getTenantProfileCached(tenantId)`) with zero `headers()` or `cookies()` reads inside the shell. A zero-DOM sibling `<Suspense fallback={null}><StorefrontHeaderGuard tenantId={tenantId} localePref={localePref} /></Suspense>` inside `StorefrontShell`, plus `requireActiveStorefrontContext(tenantId, localePref)` inside each child `page.tsx` `<Suspense>`, enforces `x-haatghor-tenant-id === tenantId` (`notFound()` on mismatch) as defense-in-depth behind `proxy.ts`'s external `/hg-internal/*` block.
* **Cached Read Models (`'use cache'`):**
  * `getTenantProfileCached(tenantId)` (`cacheTag("tenant:<id>:profile")`): resolves `logoUrl` via credential-free `getPublicMediaUrl(logoKey)` in `@haatghor/storage`.
  * `getStorefrontCatalogCached(tenantId)` (`cacheTag("tenant:<id>:catalog")`): slim active catalog summary (active categories + active product cards with primary image `publicUrl`, variant min/max/swatch `color_hex`, and bundle badge indicator—omitting `descriptionEn`/`descriptionBn`, secondary gallery images, and `stockQty`).
  * `getStorefrontProductBySlugCached(tenantId, productSlug)` (`cacheTag("tenant:<id>:catalog")`): full active product detail (descriptions, all media with `publicUrl`, variants without `stockQty`, volume bundles).
  * `getStorefrontDeliveryRulesCached(tenantId)` (`cacheTag("tenant:<id>:delivery")`): 3 BD `delivery_rules` rows (`feePaisa`, `freeShippingThresholdPaisa`).
* **Uncached `<Suspense>` Boundaries:**
  * **PDP Live Stock Badge (`<ProductStockIsland>`):** Queries `getLiveProductVariantStock(tx, tenantId, productId)` inside `<Suspense>` with a fixed-height badge skeleton, streaming `Record<variantId, number>` into client buy-box state (`In Stock`, `Only N left` for `1..5`, `Out of Stock` for `0`). The buy-box itself renders immediately from `tenant:<id>:catalog`, and `cart/quote` + `checkout/cod` remain authoritative.
  * **Typo-Tolerant Search (`/catalog?q=`):** Calls `searchActiveStorefrontCatalog(tx, tenantId, { query, categorySlug, limit: 24 })` uncached inside `<Suspense>` (Zod-bounding `q` to `<= 100` chars; supporting `categorySlug` in both `< 2`-char and `pg_trgm` branches via `categories` join and returning full storefront card projections in one query).
  * **`/orders/[orderNumber]`:** Always uncached inside `<Suspense>`; fetches by `(tenantId, orderNumber)` via `getOrderReceiptByNumber(tx, tenantId, orderNumber)` and validates `?token=` via `verifyReceiptToken()` (`crypto.timingSafeEqual`).

### 3. Theme Presets, Bilingual Dictionary & Currency (`@haatghor/ui` & `@haatghor/shared`)

* **Zero-Network Font Stack & Theme Tokens:** `packages/ui/src/storefront-themes.ts` exports `STOREFRONT_THEME_TOKENS` (palettes, surfaces, borders, radii, typography scales for `editorial-minimal`, `warm-craft`, `bold-street`, `beauty-soft`) and `getStorefrontThemeCssVars(preset, accentHex)` computing `--hg-accent` and WCAG AA `--hg-accent-fg` (`getContrastingTextHex(accentHex)` -> `#16211D` or `#FFFFFF`). Uses a zero-network CSS Bangla/Latin font stack (omitting `next/font/google` build-time fetches) with `line-height: 1.6` for Bangla copy.
* **Server-Resolved Media & Placeholders:** `@haatghor/storage` exports credential-free `getPublicMediaUrl(key, publicBaseUrl?)` (reading only `S3_PUBLIC_BASE_URL`, returning `null` if absent, and reused by `S3StorageAdapter.getPublicUrl()`). Missing `logoUrl` or product images render deterministic monogram/swatch placeholders inside fixed aspect-ratio frames (`aspect-square` / `aspect-[4/5]`); hero and primary PDP images set `fetchPriority="high"` (`loading="lazy"` below the fold).
* **Bilingual Dictionary & Formatting (`@haatghor/shared`):**
  * Extend `formatBdtFromPaisa(paisa, locale: StoreLocale = "en")` (`import type { StoreLocale }` to avoid circular runtime imports with `catalog.ts`), mapping `"bn"` whole taka via `bn-BD` and 2-digit remainder paisa to Bengali digits (`০-৯`) via integer arithmetic.
  * Export `pickLocalizedText(locale, en, bn)` (checking `bn?.trim()`) and typed `STOREFRONT_COPY` (`satisfies Record<StoreLocale, ...>`).

### 4. Drizzle Schema, `0004_*` / `0005_*` Migrations & `FORCE ROW LEVEL SECURITY`

All money columns use PostgreSQL `integer` (`number` in JS) with `>= 0` `CHECK` constraints, `uuidv7()` primary keys, `ENABLE` + `FORCE ROW LEVEL SECURITY` (`haatghor_app` `NOBYPASSRLS`), and `createTenantRlsPolicies()`.

1. **`coupons` (`0004_*`):** Add `unique("coupons_tenant_id_id_unique").on(t.tenantId, t.id)` for composite FK integrity.
2. **`orders` (`0004_*`):**
   * `id` (`uuidv7()`), `tenant_id` (`REFERENCES tenants(id)`), `order_number` (`text`, `CHECK (order_number ~ '^HG-[0-9]{6}-[0-9A-HJ-NP-TV-Z]{10}$')`, `UNIQUE (tenant_id, order_number)`), `idempotency_key` (`text`, `UNIQUE (tenant_id, idempotency_key)`), `payload_hash` (`text`), `receipt_token_hash` (`text`).
   * Customer & delivery: `customer_name` (`text`), `customer_phone` (`text`, `CHECK (customer_phone ~ '^01[3-9][0-9]{8}$')`), `delivery_zone` (`'inside_dhaka' | 'sub_dhaka' | 'outside_dhaka'`), `delivery_address` (`text`), `customer_note` (`text NOT NULL DEFAULT ''`).
   * Forward-compatible state columns (constrained in Gate 3 to active Gate 3 values; Gate 4 forward migrations will expand `CHECK`s once MFS and courier workflows are designed): `payment_method` (`CHECK (payment_method IN ('cod'))`), `payment_status` (`CHECK (payment_status IN ('unpaid'))`), `order_status` (`CHECK (order_status IN ('pending'))`).
   * Coupon & paisa snapshots (`subtotal_paisa` stores pre-discount `rawSubtotalPaisa`; `coupon_discount_paisa` stores the capped applied discount): `coupon_id` (`uuid`, nullable), `coupon_code` (`text`, nullable), `subtotal_paisa`, `bundle_discount_paisa`, `coupon_discount_paisa`, `delivery_fee_paisa`, `total_paisa` (all `integer >= 0` with `CHECK (bundle_discount_paisa <= subtotal_paisa)`, `CHECK (coupon_discount_paisa <= subtotal_paisa - bundle_discount_paisa)`, and `CHECK (total_paisa = (subtotal_paisa - bundle_discount_paisa - coupon_discount_paisa) + delivery_fee_paisa)`), `UNIQUE (tenant_id, id)`, `created_at`, `updated_at`.
3. **`order_items` (`0004_*`):**
   * `id` (`uuidv7()`), `tenant_id` (`REFERENCES tenants(id)`), `order_id` (`uuid`), `product_id` (`uuid`, nullable), `variant_id` (`uuid`, nullable), `product_title_en`, `product_title_bn` (nullable), `variant_title`, `sku`, `unit_price_paisa` (`>= 0`), `qty` (`CHECK (qty BETWEEN 1 AND 99)`), `bundle_discount_paisa` (`>= 0`, `CHECK (bundle_discount_paisa <= unit_price_paisa * qty)`), `line_total_paisa` (`>= 0`, `CHECK (line_total_paisa = unit_price_paisa * qty - bundle_discount_paisa)`), `created_at`.
   * Composite FK `(tenant_id, order_id) REFERENCES orders(tenant_id, id) ON DELETE CASCADE`.
4. **Custom SQL (`0005_*`):**
   * `ALTER TABLE "orders" FORCE ROW LEVEL SECURITY;` and `ALTER TABLE "order_items" FORCE ROW LEVEL SECURITY;`
   * Column-scoped nullable composite FKs: `orders(tenant_id, coupon_id) REFERENCES coupons(tenant_id, id) ON DELETE SET NULL (coupon_id)`, `order_items(tenant_id, product_id) REFERENCES products(tenant_id, id) ON DELETE SET NULL (product_id)`, `order_items(tenant_id, product_id, variant_id) REFERENCES product_variants(tenant_id, product_id, id) ON DELETE SET NULL (variant_id)`, and `order_items_tenant_variant_id_fk` `order_items(tenant_id, variant_id) REFERENCES product_variants(tenant_id, id) ON DELETE SET NULL (variant_id)` (ensuring `variant_id` is nullified even after `order_items_tenant_product_fk` nullifies `product_id` during parent product deletion).

### 5. Cart Lifecycle, Quote DTOs, Atomic Checkout & Locale Cookie

* **Client Cart (`hg_cart:v1:${tenantId}`):** Persists `{ version: 1, items: Array<{ variantId: string; qty: number }> }` in `localStorage`, validated via Zod on read and synced via `useSyncExternalStore` with a frozen SSR snapshot. `/checkout` mints a `crypto.randomUUID()` `idempotencyKey` per checkout session (regenerated only when cart lines, coupon, or delivery inputs change; reused across 4G retry clicks; cleared along with `hg_cart:v1:${tenantId}` upon `200`/`201` order confirmation). `/cart` and `/checkout` reserve fixed-height loading skeletons during hydration/quote fetch (`CLS = 0.00`).
* **Shared Pricing Waterfall (`computeStorefrontPricingWaterfall` in `@haatghor/shared`):** Composes `calculateVolumeBundleDiscountPaisa()` and `validateCouponEligibility()` so `quoteStorefrontCart` and `placeGuestCodOrder` share one exact calculation path:
  * Deduplicate `lines` by `variantId` (summing qty, max `50` lines, `1..99` qty, sorted `variantId ASC`).
  * `quoteStorefrontCart` (`POST /api/storefront/cart/quote`, `lines` `min(0)`..`max(50)`): returns HTTP `200` with per-line `{ variantId, requestedQty, availableStockQty, effectiveQty, status: "available" | "insufficient_stock" | "unavailable", ... }` (where `"available"` has `effectiveQty = requestedQty`; `"insufficient_stock"` has `stock_qty > 0 && requestedQty > stock_qty` and `effectiveQty = stock_qty`; `"unavailable"` has missing/archived/out-of-stock variant and `effectiveQty = 0`), `canCheckout: boolean` (`lines.length > 0 && lines.every(l => l.status === "available")`), waterfall totals calculated over `effectiveQty > 0` (`rawSubtotalPaisa -> bundleDiscountPaisa -> netMerchandisePaisa -> couponDiscountPaisa -> discountedMerchandisePaisa -> freeShipping -> deliveryFeePaisa -> totalPaisa`), and embedded `coupon: { status: "none" | "applied" | "INVALID_OR_UNAVAILABLE" | "MIN_ORDER_NOT_MET", code, discountPaisa, minOrderPaisa? }` (`400` on invalid JSON/Zod; `422 DELIVERY_ZONE_UNAVAILABLE` if `delivery_rules` row missing).
* **Transactional Guest COD Checkout (`POST /api/storefront/checkout/cod`):**
  1. Require `lines` `min(1)`..`max(50)`, `idempotencyKey: z.string().uuid()`, normalize BD phone (`+8801...`/`8801...`/spaces/hyphens -> `01[3-9]\d{8}`), normalize `couponCode` (`trim().toUpperCase() || null`), and compute SHA-256 `payload_hash` over canonicalized fields (`{ lines: sortedDeduplicatedLines, deliveryZone, couponCode, customerName, customerPhone: normalizedPhone, deliveryAddress, customerNote }` — excluding `idempotencyKey`).
  2. Inside `withTenant(tenantId)` (default pool configured with `connectionTimeoutMillis: 2000`):
     * Step 1: Acquire `SELECT pg_advisory_xact_lock(hashtext($tenantId::text), hashtext($idempotencyKey))` so concurrent duplicate retries serialize cleanly before touching inventory.
     * Step 2: Query `orders` by `(tenant_id, idempotency_key)`. If a row exists: verify `payload_hash` (`200` + re-derived `receiptToken` on match; `409 IDEMPOTENCY_CONFLICT` on mismatch).
     * Step 3: Execute a single set-based `UNNEST` CTE in `variantId ASC` order checking `products.status = 'active'` and atomically decrementing `product_variants.stock_qty` (`WHERE stock_qty >= qty`), returning `409 PRODUCT_UNAVAILABLE` if any variant is missing or non-active, or `409 INSUFFICIENT_STOCK` if stock is below requested `qty`.
     * Step 4: Validate optional `couponCode` read-only via `validateCouponEligibility` (`422 MIN_ORDER_NOT_MET` with `minOrderPaisa` if active/windowed/below cap and below `min_order_paisa`; `409 INVALID_OR_UNAVAILABLE` otherwise). Resolve `delivery_rules` (`422 DELIVERY_ZONE_UNAVAILABLE` if missing). Compute waterfall with `computeStorefrontPricingWaterfall()` (capping `couponDiscountPaisa` at `netMerchandisePaisa`).
     * Step 5: Generate `orderNumber = "HG-YYMMDD-<10 Crockford Base32 chars>"` (`Asia/Dhaka` `UTC+6` date + `crypto.randomBytes`, eliminating per-checkout `SAVEPOINT` subtransactions), insert `orders` (`RETURNING id`), insert `order_items`, and—if `couponCode` was applied—execute `UPDATE coupons SET used_count = used_count + 1 ... WHERE ...` as the final write before commit (`409 INVALID_OR_UNAVAILABLE` if 0 rows).
     * Step 6: Derive `receiptToken = base64url(HMAC_SHA256(RECEIPT_TOKEN_SECRET, "${tenantId}:${orderId}:${idempotencyKey}"))` and update `receipt_token_hash = sha256(receiptToken)` before commit (or pre-select `uuidv7()` once before insert so `orders` inserts `receipt_token_hash` in 1 write). Return `201 Created`.
  3. All `/api/storefront/*` JSON responses set `Cache-Control: no-store`. Only `POST /api/storefront/locale` sets `hg_locale` (`HostOnly`, `SameSite=Lax`, `Path=/`, `Max-Age=31536000`, `secure` derived from `TRUST_PROXY_HEADERS === "true" && x-forwarded-proto.includes("https")` or `request.url.startsWith("https://")`, never `NODE_ENV`).

## Alternatives Considered

### Alternative A: Routing Gate 3 Under `/hg-internal/store/[tenantSlug]/**` and `/api/store/*`
* **Pros**: Matches slug-based public storefront URL conventions.
* **Cons**: Contradicts Gate 1's `apps/web/src/proxy.ts` (`/hg-internal/sites/[tenantId]` + `/api/storefront/*` allowlist), breaks UUID validation against `x-haatghor-tenant-id`, and widens the proxy API allowlist.
* **Reason for Rejection**: Preserving Gate 1's `/hg-internal/sites/[tenantId]` rewrite prefix and `/api/storefront/*` allowlist keeps the proxy security boundary unchanged while supporting internal `[localePref]` segmentation.

### Alternative B: Layout-Level `cookies()` `<Suspense>` Wrapper Around `{children}`
* **Pros**: Avoids adding `[localePref]` to internal rewrite paths.
* **Cons**: Turns every storefront route into a dynamic PPR hole behind a skeleton, harming `LCP < 1.5s` and preventing concurrent child `page.tsx` components from receiving `effectiveLocale`.
* **Reason for Rejection**: Mapping `hg_locale` in `proxy.ts` into a bounded 3-value `[localePref]` segment keeps the layout shell, header, and hero inside the static PPR shell with at most 3 cache variants per tenant.

### Alternative C: Cross-Variant Volume Bundle Aggregation Across Different Variant Prices
* **Pros**: Lets buyers mix differently priced variants of one product to hit a quantity tier.
* **Cons**: Incompatible with Gate 2's `calculateVolumeBundleDiscountPaisa(unitPricePaisa, qty, bundles)` signature and forces arbitrary fractional paisa allocation across `order_items`.
* **Reason for Rejection**: Evaluating `volume_bundles` per deduplicated `variantId` line keeps pricing deterministic and consistent with Gate 2's dashboard preview.

### Alternative D: Separate Read `pg.Pool` / In-Process Concurrency Queue for Storefront Browse Traffic
* **Pros**: Isolates browse/search connections from `checkout/cod` inside Node.js.
* **Cons**: Duplicates edge rate-limiting deferred to Cloudflare/Traefik ([01-multi-tenant-rls.md](./01-multi-tenant-rls.md)), complicates `withTenant()`, and fragments the `max: 10` connection budget prematurely.
* **Reason for Rejection**: Adding `connectionTimeoutMillis: 2000` on `getDefaultDbPool()` fails fast under contention without adding a third `pg.Pool` or in-process queue.

### Alternative E: Server-Side PostgreSQL `carts` Table & `next/font/google` Bundling
* **Pros**: Cross-device cart persistence and bundled Google Fonts CSS.
* **Cons**: Server carts cause unauthenticated DB write load from crawlers; `next/font/google` introduces an external network dependency during offline Docker/CI builds.
* **Reason for Rejection**: Tenant-namespaced `localStorage` (`hg_cart:v1:${tenantId}`) with authoritative server quotes avoids bot write load, and a zero-network CSS font stack keeps builds offline-deterministic.

## Non-Functional Requirements

* **Security & Privacy:**
  * Every `/api/storefront/*` route asserts `x-haatghor-surface === "storefront"` and UUID `x-haatghor-tenant-id` (`404` on mismatch, blocking `api.<ROOT_DOMAIN>` calls) and returns `Cache-Control: no-store`.
  * `orders` and `order_items` enforce `ENABLE` + `FORCE ROW LEVEL SECURITY` under `haatghor_app` (`NOBYPASSRLS`) and composite `(tenant_id, ref_id)` foreign keys.
  * `RECEIPT_TOKEN_SECRET` (min 32 chars) stays server-only inside `@haatghor/db/service`; `orders` stores only `receipt_token_hash`; `/orders/[orderNumber]` enforces `verifyReceiptToken()` (`crypto.timingSafeEqual`), `Cache-Control: no-store, private`, `Referrer-Policy: no-referrer`, and `noindex`.
  * `hg_locale` cookie is `HostOnly` ([DEC-ARCH-05](../DECISIONS.md#dec-arch-05-origin-isolated-auth-boundaries)) with protocol-derived `secure` gated by `TRUST_PROXY_HEADERS === "true"`.
* **Performance & Latency ([DEC-ARCH-06](../DECISIONS.md#dec-arch-06-enforced-storefront-performance-budget--honest-ux)):**
  * Targets `LCP < 1.5s` on 4G, `CLS = 0.00`, and `INP < 100ms` via static PPR shells, zero external font fetches, fixed aspect-ratio placeholders/skeletons, `useSyncExternalStore` frozen SSR cart snapshot, and `fetchPriority="high"` on LCP images.
* **Rollout & Rollback:**
  * Forward-only Drizzle migrations (`0004_*`, `0005_*`) under `haatghor_migrator`; `RECEIPT_TOKEN_SECRET` documented in `.env.example` and configured in `.env.local` and `.github/workflows/ci.yml`.
  * `orders` columns (`payment_method`, `payment_status`, `order_status`) are provisioned with Gate 3 `CHECK`s that Gate 4 will expand via forward `ALTER TABLE` migrations when MFS and courier state machines are finalized.

## Risks & Mitigations

* **Unauthenticated COD Inventory/Coupon Drain:** Bots could submit repeated Guest COD orders to lock `stock_qty` or exhaust `coupons.used_count`. *Mitigation:* Edge rate-limiting/WAF via Cloudflare/Traefik (`DEC-ARCH` ingress boundary), strict per-request line/qty caps (`<= 50` lines, `1..99` qty), and future Gate 4/5 phone OTP / merchant fraud-cancel workflows.
* **Database Pool Saturation (`max: 10`) Under Burst Browse/Search Traffic:** High concurrent `<ProductStockIsland>` or `/catalog?q=` scans share the `haatghor_app` pool. *Mitigation:* Set `connectionTimeoutMillis: 2000` on `getDefaultDbPool()`, bound `q <= 100` chars (`limit: 24`), and execute `UNNEST` batch stock updates + end-of-tx coupon updates to minimize lock duration.
* **`localStorage` Unavailability or Quota Errors:** Private browsing modes or corrupted storage values can break cart writes/reads. *Mitigation:* Wrap `localStorage` access in `try/catch` with in-memory fallback for the active tab and Zod parsing that resets malformed `hg_cart:v1:${tenantId}` payloads.
* **`RECEIPT_TOKEN_SECRET` Rotation:** Rotating `RECEIPT_TOKEN_SECRET` alters HMAC output on in-flight idempotent retries. *Mitigation:* Persisted `/orders/[orderNumber]?token=` links remain valid via stored `receipt_token_hash`, and optional `RECEIPT_TOKEN_SECRET_PREVIOUS` allows verifying/re-deriving in-flight retries during key rotation.

## Detailed Implementation Plan

### Target Files to Create / Modify

#### 1. `packages/shared/src/money.ts`, `packages/shared/src/errors.ts`, `packages/shared/src/storefront.ts`, & `packages/shared/src/index.ts` (Modify / Create)
* **Type / Scope**: Currency Formatting, Domain Error Codes, Pricing Waterfall, Zod Schemas & Bilingual Dictionary
* **Proposed Changes**:
  * Update `packages/shared/src/money.ts`: extend `formatBdtFromPaisa(paisa, locale: StoreLocale = "en")` using `import type { StoreLocale } from "./catalog"` (avoiding circular runtime import), mapping `"bn"` whole taka via `bn-BD` and 2-digit remainder paisa to Bengali digits (`০-৯`) via integer arithmetic.
  * Update `packages/shared/src/errors.ts`: extend `AppErrorCode` (or add `StorefrontErrorCode` + `StorefrontAppError` carrying optional `minOrderPaisa`) covering `PRODUCT_UNAVAILABLE`, `INSUFFICIENT_STOCK`, `INVALID_OR_UNAVAILABLE`, `MIN_ORDER_NOT_MET`, `DELIVERY_ZONE_UNAVAILABLE`, `IDEMPOTENCY_CONFLICT`.
  * Create `packages/shared/src/storefront.ts`: export `normalizeBdPhone(raw)`, `bdPhoneSchema`, `cartLineInputSchema`, `cartQuoteRequestSchema` (`lines` `min(0)`..`max(50)`, `deliveryZone`, optional trimmed/uppercased `couponCode`), `codCheckoutRequestSchema` (extends quote with `lines.min(1)`, `idempotencyKey: uuid`, `customerName` 2..80, `customerPhone`, `deliveryAddress` 5..300, optional `customerNote` default `""` max 300), `catalogSearchQuerySchema` (`q` max 100, optional `category`), `localePreferenceSchema`, `computeStorefrontPricingWaterfall()`, `getContrastingTextHex(hex)`, `pickLocalizedText(locale, en, bn)`, `cartStorageSchema` (`{ version: 1, items }`), and `STOREFRONT_COPY` (`satisfies Record<StoreLocale, ...>`).
  * Re-export all symbols from `packages/shared/src/index.ts`.

#### 2. `packages/storage/src/public-url.ts`, `packages/storage/src/adapter.ts`, & `packages/storage/src/index.ts` (Create / Modify)
* **Type / Scope**: Credential-Free Public Media URL Helper
* **Proposed Changes**:
  * Create `packages/storage/src/public-url.ts`: export `getPublicMediaUrl(key: string | null, publicBaseUrl?: string): string | null` reading only `S3_PUBLIC_BASE_URL` (no `S3Client` or write-credential validation; returns `null` if `key` or base URL is absent).
  * Update `packages/storage/src/adapter.ts` (`S3StorageAdapter.getPublicUrl`) to delegate to `getPublicMediaUrl`, and export `getPublicMediaUrl` from `packages/storage/src/index.ts`.

#### 3. `packages/ui/package.json`, `packages/ui/src/storefront-themes.ts`, & `packages/ui/src/index.ts` (Modify / Create)
* **Type / Scope**: Zero-Network Storefront Theme Tokens & Accent Contrast Helpers
* **Proposed Changes**:
  * Add `"@haatghor/shared": "workspace:*"` to `packages/ui/package.json`.
  * Create `packages/ui/src/storefront-themes.ts`: export `STOREFRONT_THEME_TOKENS` (concrete `surface`, `surfaceMuted`, `border`, `radius`, `headingClass`, `bodyLineHeight: "1.6"` maps for `editorial-minimal`, `warm-craft`, `bold-street`, `beauty-soft`, plus CSS Bangla/Latin font stack) and `getStorefrontThemeCssVars(preset, accentHex)` computing `--hg-accent` and `--hg-accent-fg` via `getContrastingTextHex`.
  * Export both symbols from `packages/ui/src/index.ts`.

#### 4. `packages/db/` Schema, Migrations (`0004_*`, `0005_*`), Client, Services & Exports (Modify / Create)
* **Type / Scope**: `orders` / `order_items` Schema, `FORCE ROW LEVEL SECURITY`, Pool Timeout, Receipt Crypto & Checkout Services
* **Proposed Changes**:
  * Update `packages/db/src/client.ts`: set `connectionTimeoutMillis: 2000` on `getDefaultDbPool()`.
  * Update `packages/db/src/schema/coupons.ts`: add `unique("coupons_tenant_id_id_unique").on(t.tenantId, t.id)`.
  * Create `packages/db/src/schema/orders.ts` and `packages/db/src/schema/order-items.ts`: `uuidv7()`, `integer` paisa `>= 0` `CHECK`s (`bundle_discount_paisa <= subtotal_paisa`, `coupon_discount_paisa <= subtotal_paisa - bundle_discount_paisa`, `total_paisa = (subtotal_paisa - bundle_discount_paisa - coupon_discount_paisa) + delivery_fee_paisa`, `qty BETWEEN 1 AND 99`, `bundle_discount_paisa <= unit_price_paisa * qty`, `line_total_paisa = unit_price_paisa * qty - bundle_discount_paisa`), `order_number` Crockford Base32 regex `CHECK`, `customer_phone` regex `CHECK`, Gate 3 `payment_method` / `payment_status` / `order_status` `CHECK`s, `UNIQUE (tenant_id, order_number)`, `UNIQUE (tenant_id, idempotency_key)`, `UNIQUE (tenant_id, id)`, `(tenant_id, order_id) ON DELETE CASCADE`, and `createTenantRlsPolicies()`.
  * Export new schemas/types in `packages/db/src/schema/index.ts`, register `orders.ts` and `order-items.ts` in `packages/db/drizzle.config.ts`, and generate `packages/db/drizzle/0004_*.sql` + `packages/db/drizzle/meta/*` and `packages/db/drizzle/0005_*.sql` (`ALTER TABLE "orders" FORCE ROW LEVEL SECURITY;`, `ALTER TABLE "order_items" FORCE ROW LEVEL SECURITY;`, and column-scoped `ON DELETE SET NULL` composite FKs on `orders(tenant_id, coupon_id)` and `order_items(tenant_id, product_id)` / `(tenant_id, product_id, variant_id)`).
  * Create `packages/db/src/services/receipt-token.ts`: pure `node:crypto` helpers `deriveReceiptToken`, `hashReceiptToken`, `verifyReceiptToken` (`crypto.timingSafeEqual`), reading `RECEIPT_TOKEN_SECRET` (and optional `RECEIPT_TOKEN_SECRET_PREVIOUS`) lazily.
  * Create `packages/db/src/services/storefront.ts`: `listActiveStorefrontCatalog(tx, tenantId)` (slim card summaries without descriptions/secondary media/`stockQty`), `getActiveStorefrontProductBySlug(tx, tenantId, slug)` (without `stockQty`), `searchActiveStorefrontCatalog(tx, tenantId, { query, categorySlug, limit })` (single-query storefront search projection handling `categorySlug` in both `< 2`-char and `pg_trgm` branches), `getLiveProductVariantStock(tx, tenantId, productId)`, and `getOrderReceiptByNumber(tx, tenantId, orderNumber)`.
  * Create `packages/db/src/services/checkout.ts`: `quoteStorefrontCart(tx, tenantId, input)` (using `computeStorefrontPricingWaterfall()`) and `placeGuestCodOrder(tenantId, input, options?: { db?: DbClient; receiptTokenSecret?: string; previousReceiptTokenSecret?: string })` (implementing `pg_advisory_xact_lock`, `UNNEST` batch variant update, read-only coupon check + end-of-tx `used_count` increment, `Asia/Dhaka` Crockford Base32 `order_number`, and `receipt_token_hash` persistence).
  * Re-export all new services/crypto helpers from `packages/db/src/service.ts` and re-export them plus `Order`, `NewOrder`, `OrderItem`, `NewOrderItem` from `packages/db/src/index.ts`.

#### 5. `apps/web/src/proxy.ts`, `src/lib/**`, & `src/app/api/storefront/**` (Modify / Create)
* **Type / Scope**: Proxy `[localePref]` & Receipt Headers, Cache Read Models, Client Cart Store & Storefront APIs
* **Proposed Changes**:
  * Update `apps/web/src/proxy.ts`: inspect `hg_locale` cookie (`"en" | "bn" | "default"`) and rewrite storefront page requests to `/hg-internal/sites/${tenant.tenantId}/${localePref}${suffix}${search}`; attach `Cache-Control: no-store, private` and `Referrer-Policy: no-referrer` on `/orders` and `/orders/*`.
  * Update `apps/web/src/lib/tenant-profile-cache.ts`: resolve `logoUrl` via credential-free `getPublicMediaUrl(profile.logoKey)`.
  * Create `apps/web/src/lib/storefront-cache.ts`: `'use cache'` wrappers `getStorefrontCatalogCached(tenantId)`, `getStorefrontProductBySlugCached(tenantId, slug)` (`tenant:<id>:catalog`), and `getStorefrontDeliveryRulesCached(tenantId)` (`tenant:<id>:delivery`), resolving media URLs via `getPublicMediaUrl()`.
  * Create `apps/web/src/lib/storefront-context.ts`: React-`cache()`d `requireActiveStorefrontContext(tenantId, localePref)` validating UUID === `x-haatghor-tenant-id` and `localePref` (`"default" | "en" | "bn"`).
  * Create `apps/web/src/lib/storefront-api.ts` (modeled on `apps/web/src/lib/dashboard-api.ts`): `requireStorefrontRequestContext(request)` (asserting `x-haatghor-surface === "storefront"` and UUID `x-haatghor-tenant-id`, `404` otherwise), `noStoreJson()`, and `handleStorefrontError()`.
  * Create `apps/web/src/lib/cart-store.ts`: `hg_cart:v1:${tenantId}` `useSyncExternalStore` hook with frozen `EMPTY_CART_SNAPSHOT`, `try/catch` storage guards, and Zod validation.
  * Create `apps/web/src/app/api/storefront/cart/quote/route.ts` (`POST`), `apps/web/src/app/api/storefront/checkout/cod/route.ts` (`POST`), and `apps/web/src/app/api/storefront/locale/route.ts` (`POST`, setting `HostOnly` `hg_locale` cookie with protocol-derived `secure` gated by `TRUST_PROXY_HEADERS === "true"`).

#### 6. `apps/web/src/app/hg-internal/sites/[tenantId]/[localePref]/**` (Replace `[tenantId]/page.tsx`)
* **Type / Scope**: 6-Route Static-PPR Bilingual Storefront Shell & Islands
* **Proposed Changes**:
  * Remove `apps/web/src/app/hg-internal/sites/[tenantId]/page.tsx` and create `[localePref]/layout.tsx` (wrapping `<StorefrontShell>` in `<Suspense fallback={<StorefrontShellFallback />}>` for Next.js 16.5 dynamic `params`, rendering themed wrapper `lang={effectiveLocale}`, `--hg-accent`/`--hg-accent-fg`, header with `EN`/`বাংলা` switcher and fixed-size cart badge, footer, `{children}`, and sibling `<Suspense fallback={null}><StorefrontHeaderGuard /></Suspense>`).
  * Create `[localePref]/_components/storefront-chrome.tsx` (`StorefrontHeader` with integrated `EN`/`বাংলা` switcher calling `POST /api/storefront/locale` + `window.location.reload()` to avoid Next.js 16 `<Activity>` duplicate trees, and `StorefrontFooter`), `storefront-header-guard.tsx`, `catalog-grid.tsx`, `product-buy-box.tsx`, `product-stock-island.tsx`, `cart-view.tsx`, and `checkout-form.tsx`.
  * Create `[localePref]/page.tsx` (`/`), `catalog/page.tsx` (`/catalog`), `products/[slug]/page.tsx` (`/products/[slug]` with fixed-height `<Suspense>` `<ProductStockIsland>`), `cart/page.tsx` (`/cart`), `checkout/page.tsx` (`/checkout`, using `window.location.assign` on order confirmation), and non-streaming `orders/[orderNumber]/route.ts` (`/orders/[orderNumber]`, returning true HTTP `404` on invalid/missing token and `noindex, nofollow` + `no-referrer` headers/meta).

#### 7. `.env.example`, `package.json`, `playwright.config.ts`, `eslint.config.mjs`, `vitest.config.ts`, `tsconfig.test.json`, `.github/workflows/ci.yml`, & `tests/` Suites (Modify / Create)
* **Type / Scope**: Env Contract, Lint/Test Tooling, CI Pipeline & Full Test Suites
* **Proposed Changes**:
  * Add `RECEIPT_TOKEN_SECRET` (min 32 chars) and optional `RECEIPT_TOKEN_SECRET_PREVIOUS` to `.env.example` (plus local `.env.local`) and `.github/workflows/ci.yml`.
  * Pin `"@playwright/test": "1.65.2"` (published `2026-12-01T17:55:19.157Z`, >24h before `2026-12-08`) in root `package.json` `devDependencies` and add `"test:e2e": "playwright test"`.
  * Create `playwright.config.ts`: enforce `haatghor_test` DB check, launch compiled `next start` (`HOSTNAME=localhost`, `PORT=3000`, `ROOT_DOMAIN=localhost:3000`), and configure mobile (`390x844`) + desktop (`1280x720`) projects.
  * Update `eslint.config.mjs` (`files: ["tests/**/*.ts", "vitest.config.ts", "playwright.config.ts"]`, adding `globals.browser` for `tests/e2e/**/*.ts`), `tsconfig.test.json` (include `playwright.config.ts`), and `vitest.config.ts` (`exclude: ["tests/e2e/**"]`).
  * Update `.github/workflows/ci.yml`: add `RECEIPT_TOKEN_SECRET`, run `pnpm exec playwright install --with-deps chromium`, and run `pnpm test:e2e`.
  * Create `tests/unit/storefront-helpers.test.ts` (`formatBdtFromPaisa` `bn`/`en`, `normalizeBdPhone`, `getContrastingTextHex`, `computeStorefrontPricingWaterfall`), `tests/rls/orders-isolation-and-concurrency.test.ts` (RLS isolation, composite FKs, parallel last-1-stock & `max_uses = 1` coupon races, concurrent identical `idempotency_key` retry + mismatch `409`, `409 PRODUCT_UNAVAILABLE`, `422 DELIVERY_ZONE_UNAVAILABLE`, `422 MIN_ORDER_NOT_MET` vs `409 INVALID_OR_UNAVAILABLE`, and `ON DELETE SET NULL` history retention when deleting `product_variants`, `products`, and `coupons`), `tests/cache/storefront-cache-isolation.test.ts` (2-tenant cold-start `profile|catalog|delivery` isolation + uncached live `stock_qty`), and `tests/e2e/storefront.spec.ts` (isolated test tenant + MinIO image fixture via `pg` + MinIO HTTP PUT + `POST /api/internal/revalidate` with `afterAll` cleanup; mobile + desktop browse, `EN`/`বাংলা` switch, typo search, swatch PDP, cart/coupon/delivery quote, COD checkout, and receipt token guard with zero console errors, strictly zero `"server-only"` imports).

### Verification Plan

* **Typecheck**: `pnpm typecheck` (`apps/*`, `packages/*`, `tests/`, `playwright.config.ts`) — exit code `0`.
* **Lint**: `pnpm lint` (`eslint .` enforcing [AGENTS.md](file:///d:/Code/Haatghor/AGENTS.md) rules) — exit code `0`, zero warnings.
* **Build**: `pnpm build` (`next build` with `cacheComponents: true` offline without Google Font fetches) — exit code `0`.
* **Unit + Real PostgreSQL 18 RLS, Concurrency & Cache Isolation**: `pnpm test` against `haatghor_test` + Valkey 9.2 — verifies `orders`/`order_items` `FORCE ROW LEVEL SECURITY`, `ON DELETE SET NULL` retention on deleting `product_variants`/`products`/`coupons`, concurrent stock/coupon/idempotency races, edge-case error codes (`409 PRODUCT_UNAVAILABLE`, `422 DELIVERY_ZONE_UNAVAILABLE`, `422 MIN_ORDER_NOT_MET`, `409 INVALID_OR_UNAVAILABLE`), Gate 1's `use-cache-isolation.test.ts`, and Gate 3's 2-tenant `'use cache'` isolation + live `stock_qty`.
* **Playwright E2E**: `pnpm test:e2e` — mobile (`390x844`) and desktop (`1280x720`) flows across `http://kalam.localhost:3000`, `http://rodela.localhost:3000`, and isolated MinIO-backed test fixtures against `next build && next start`, PostgreSQL 18, Valkey 9.2, and MinIO with zero console errors.

*Drafted with EGM*
