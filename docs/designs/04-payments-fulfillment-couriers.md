# Gate 4: Manual MFS Payments, Merchant Fulfillment & Steadfast Courier Dispatch

* **Author:** MD. Ahnaf Shahryar Nayem (@asnayem1122)
* **Status:** Approved
* **Date:** 2026-12-08

## Overview

Gate 4 extends Gate 3's Guest Cash on Delivery (COD) storefront ([03-haatghor-aura.md](./03-haatghor-aura.md)) and Gate 2's seller control plane ([02-merchant-guild.md](./02-merchant-guild.md)) into an end-to-end **Manual Mobile Financial Services (MFS: bKash / Nagad / Rocket)** payment workflow, **merchant order fulfillment dashboard**, **print-ready Bangladesh (BD) invoice and packing slip**, and **Steadfast courier dispatch + webhook reconciliation** system. In accordance with [DEC-ARCH-03](../DECISIONS.md#dec-arch-03-zero-platform-fund-custody), Haatghor holds zero platform fund custody: buyers transfer funds directly to each merchant's configured MFS wallet (`100 paisa = 1 BDT / ৳1`) and submit their Transaction ID (`mfs_trx_id`) and sender phone (`mfs_sender_phone`) at checkout, while merchant courier credentials (`api_key`, `secret_key`) are encrypted at rest with AES-256-GCM and never exposed to browsers or logs.

All runtime database operations continue to execute exclusively under `haatghor_app` (`NOBYPASSRLS`) and `withTenant()` with PostgreSQL 18 `FORCE ROW LEVEL SECURITY` ([DEC-ARCH-02](../DECISIONS.md#dec-arch-02-shared-postgresql-18-database-with-mandatory-rls)) and composite `(tenant_id, ref_id)` foreign keys ([DEC-ARCH-07](../DECISIONS.md#dec-arch-07-cache-isolation--composite-foreign-keys)), while schema migrations run exclusively under `haatghor_migrator`.

## The Problem

Gate 3 established `orders` and `order_items` locked to `'cod' / 'unpaid' / 'pending'`, with immediate atomic stock and coupon deduction inside `placeGuestCodOrder()` (`packages/db/src/services/checkout.ts`). Expanding that foundation to Manual MFS payments, daily warehouse fulfillment, and external BD courier dispatch introduces five architectural problems:

1. **Manual MFS Abuse & TrxID Replay Under Immediate Stock Deduction:** Decrementing `product_variants.stock_qty` and incrementing `coupons.used_count` at checkout prevents overselling the last unit between two paying buyers, but without Gate 5's automated BullMQ expiry reaper, unauthenticated scripts submitting bogus MFS Transaction IDs can lock store inventory and coupon budgets in `pending_verification` until merchants manually reject them. Additionally, under `READ COMMITTED`, concurrent checkouts for the same phone number with distinct `idempotency_key` values can bypass a naive `COUNT(*) < 3` check, while an unconditional `UNIQUE` constraint on `mfs_trx_id` would permanently block buyers whose order was rejected for a typo.
2. **Dual-Axis State Coupling, Role Boundaries & Null-Safe Restocking:** Extending `orders` to 7 `order_status` values and 4 `payment_status` values without strict server-side transition invariants allows unverified or rejected MFS orders to be packed or shipped, and allows `packer` staff (read-only in Gate 2) to override financial states or edit payout numbers. Furthermore, `order_items.variant_id` and `orders.coupon_id` use column-scoped `ON DELETE SET NULL` foreign keys (`0005_orders_rls_force_and_fks.sql`), so restocking after a merchant deletes a variant or coupon must skip `NULL` references without throwing or deadlocking against concurrent checkouts.
3. **Holding Database Connections Across External Courier HTTP Calls:** `haatghor_app` enforces `statement_timeout = '5000'`, `idle_in_transaction_session_timeout = '10000'`, and `lock_timeout = '2000'` (`packages/db/scripts/bootstrap.ts`) on a `max: 10` connection pool (`packages/db/src/client.ts`). Executing outbound Steadfast HTTP requests (`create_order`, `status_by_invoice`, `status_by_cid`) inside `withTenant()` holds database connections and row locks open across external network latency, causing timeouts and starving storefront checkouts.
4. **Inbound Courier Webhooks Under `FORCE ROW LEVEL SECURITY` (`NOBYPASSRLS`):** `apps/web/src/proxy.ts` currently passes all `/api/*` paths on `api.<ROOT_DOMAIN>` with `x-haatghor-surface: api` (without resolving `x-haatghor-tenant-id`) while blocking `/api/webhooks/*` on storefront and dashboard hosts. Inbound Steadfast webhooks carry no session cookies; if a webhook handler tries to query `shipments` by `consignment_id` before setting `app.tenant_id`, `FORCE RLS` returns zero rows, while entering `withTenant()` without first validating surface, payload size, and Bearer header structure exposes the 10-connection pool to unauthenticated floods.
5. **Secret Isolation, Print Chrome & Error Semantics:** Storing merchant Steadfast credentials and MFS payout targets in `tenant_profiles` exposes them to `manager` edits and storefront `'use cache'` scopes, `DashboardShell` lacks `print:hidden` styling and store contact metadata for thermal/A4 BD invoices, and `handleDashboardError` (`apps/web/src/lib/dashboard-api.ts`) currently turns domain `AppError` exceptions into HTTP `500`.

## Goals

* **Forward `orders` Evolution & Append-Only Audit Ledger:** Expand `orders` state constraints (`cod | manual_mfs`, `unpaid | pending_verification | paid | rejected`, `pending | confirmed | packed | shipped | delivered | returned | cancelled`) without breaking existing Gate 3 COD rows, enforce cross-column MFS/payment invariants, and record immutable order history in an append-only `order_events` ledger under `FORCE ROW LEVEL SECURITY`.
* **Concurrency-Safe Manual MFS Checkout & Anti-Abuse Controls:** Let owners configure public MFS receiving accounts (`bkash | nagad | rocket`), disable `manual_mfs` on `৳0` orders, enforce a serialized cap of at most 3 open unverified MFS orders per buyer phone (`429 PENDING_MFS_LIMIT`), prevent duplicate active/paid TrxID reuse (`409 DUPLICATE_MFS_TRX_ID`) while allowing retries after rejection, preserve Gate 3 COD idempotency hashes, and render dynamic payment and courier tracking status on `/orders/[orderNumber]`.
* **Merchant Fulfillment Dashboard & Print-Ready BD Invoice (`/orders`, `/orders/[orderId]`):** Provide filterable/searchable order queues, overdue verification indicators, atomic MFS verify (`paid` + `confirmed`) and reject (`rejected` + `cancelled` + idempotent null-safe restock), explicit COD settlement (`Mark COD Paid`), manual return restock (`Confirm Return & Restock`), tracking sync (`Sync Tracking`), optional invoice contact metadata on `tenant_profiles`, and chrome-free `@media print` packing slips/invoices under strict Role-Based Access Control (`owner | manager | packer`).
* **Encrypted Courier Vault (`@haatghor/courier`), Out-of-Transaction Dispatch & Steadfast Webhooks:** Isolate Steadfast HTTP integration behind a typed `@haatghor/courier` adapter, encrypt courier API credentials at rest with tenant-bound AES-256-GCM, hash inbound webhook Bearer tokens with SHA-256, run courier HTTP calls outside database transactions using fenced dispatch leases and `invoice`-based recovery, and accept authenticated Steadfast webhooks on `api.<ROOT_DOMAIN>` under `FORCE ROW LEVEL SECURITY`.

## Non-Goals

* **Redirect-Based Bring Your Own Gateway (BYOG) Integrations (Gate 5):** SSLCommerz, UddoktaPay, and bKash PGW integrations are deferred to Gate 5 alongside `outbox_events` and BullMQ, where automated reservation-expiry reapers and async payment reconciliation belong.
* **Automated MFS Expiry Sweeper (Gate 5):** Gate 4 performs no lazy or scheduled auto-cancellation of unverified MFS orders; inventory reclamation is triggered explicitly by merchant actions (`Reject MFS & Restock`, `Cancel & Restock`, `Confirm Return & Restock`).
* **Pathao & RedX Adapters (`bd_geo_zones`):** Pathao (OAuth2 + `city_id`/`zone_id`/`area_id`) and RedX adapters remain deferred to follow-on work on the same `CourierAdapter` contract.
* **Partial-Item Refunds, `refunded` / `delivery_failed` States & Buyer Accounts:** Gate 4 restocks whole orders once (`restocked_at IS NULL`), omits `refunded`, `delivery_failed`, and `actor_type = 'system'` (deferred to Gate 5 forward migrations), and keeps storefront order tracking strictly via signed `/orders/[orderNumber]?token=...` links.
* **Async Notifications, Edge Rate Limiting, Custom Domain UI & Image Transcoding:** SMS/email alerts (`outbox_events` / BullMQ), self-serve custom domain DNS verification, upload WebP transcoding, and per-IP WAF rate limiting (deferred to Cloudflare/Traefik per [01-multi-tenant-rls.md](./01-multi-tenant-rls.md)) remain out of scope.

## Critical User Journeys (CUJs)

### CUJ 1: Owner MFS & Steadfast Setup With Zero Secret Exposure
* **Given**: A merchant `owner` and a `manager` are signed in for store `kalam` on `app.<ROOT_DOMAIN>`.
* **When**:
  1. The `owner` enables `bKash` (`Personal`, `01711000001`, Send Money instructions) and `Nagad` on `/settings`, and saves Steadfast credentials (`api_key`, `secret_key`, `webhook_secret`).
  2. The `manager` updates store invoice contact fields (`support_phone`, `store_address`), inspects payment/courier status (`GET`), and attempts to mutate MFS or courier credentials (`PUT`/`PATCH`).
  3. A `packer` attempts to read or mutate `/settings` payment/courier configs.
* **Then**: Public MFS instructions update and invalidate storefront payment cache (`tenant:<id>:payment`), courier credentials are stored encrypted at rest, `GET` responses for `owner | manager` return only `configured: true` and `last4` hints (zero plaintext secrets), `manager` updates to `support_phone`/`store_address` succeed, `manager` mutations to MFS/courier configs fail with `403`, and `packer` access to payment/courier settings fails with `403`.

### CUJ 2: Buyer Manual MFS Checkout, Duplicate TrxID Guard & Max-3 Pending Cap
* **Given**: `kalam` has `bKash` enabled, Variant `V1` has `stock_qty = 5`, and `COUPON10` has `max_uses = 5, used_count = 0`.
* **When**:
  1. Buyer A selects `bKash`, sends money off-platform, and submits a Manual MFS checkout with `mfsProvider: "bkash"`, `mfsTrxId: "  trx99abc1  "`, and `mfsSenderPhone: "+8801712345678"`.
  2. Buyer B submits a checkout using the same normalized TrxID `"TRX99ABC1"`.
  3. Buyer A submits 3 more concurrent Manual MFS orders on the same customer phone (bringing total attempts on that phone to 4).
  4. Buyer C attempts Manual MFS checkout on a `৳0` cart (100% coupon discount).
* **Then**: Buyer A's first 3 Manual MFS orders commit (`201 Created`, `payment_method = 'manual_mfs'`, `payment_status = 'pending_verification'`, `order_status = 'pending'`, stock decremented, `used_count` incremented), and `/orders/[orderNumber]?token=...` displays `"Order Received — Payment Under Review"`. Buyer B fails with `409 DUPLICATE_MFS_TRX_ID`, Buyer A's 4th concurrent open `pending_verification` request fails with `429 PENDING_MFS_LIMIT`, and Buyer C's `৳0` MFS attempt fails with `422 ZERO_TOTAL_MFS_FORBIDDEN` (with Manual MFS disabled on `/checkout` at `৳0`).

### CUJ 3: Merchant MFS Verification/Rejection, Null-Safe Restock & RBAC Enforcement
* **Given**: `kalam` has a `pending_verification` Manual MFS order `O1` (with `coupon_id` and `order_items` where one variant was later deleted) and a `pending_verification` order `O2`.
* **When**:
  1. A `packer` attempts to verify `O2` or mark `O2` packed before payment verification.
  2. A `manager` verifies `O2`, and triggers `Reject MFS & Restock` on `O1` twice concurrently.
  3. The `packer` marks `O2` as packed and opens the print view on `/orders/[O2]`.
* **Then**: `packer` verification and unpaid-pack requests fail with `403`/`409`. `O2` transitions to `payment_status = 'paid'` and `order_status = 'confirmed'`, then `packed` (`packer`), rendering a chrome-free `@media print` BD invoice without dashboard sidebar chrome. `O1` transitions to `rejected` / `cancelled`, increments surviving variant stock in deterministic order, decrements `coupons.used_count`, skips the deleted variant without throwing, records restocked and skipped items in the append-only audit log, and rejects the concurrent duplicate restock with `409 ORDER_ALREADY_RESTOCKED`.

### CUJ 4: Split-Phase Steadfast Dispatch, Loopback HTTP Verification & Webhook Reconciliation
* **Given**: `O2` (`packed`, `manual_mfs` `paid`, `total_paisa = 125000`) and `O3` (`packed`, `cod` `unpaid`, `total_paisa = 85050`) exist under `kalam`, and Steadfast points to a local loopback HTTP server in Continuous Integration (CI).
* **When**:
  1. `manager` dispatches `O2` and `O3` to Steadfast (and tests `Sync Tracking` on a stale/in-flight dispatch).
  2. Steadfast posts `delivered` for `O3` and `returned` for `O2` to `https://api.<ROOT_DOMAIN>/api/webhooks/courier/steadfast/<kalamTenantId>` with `Authorization: Bearer <webhook_secret>` (plus a duplicate replay and a bad-secret probe).
  3. `manager` marks `O3` COD paid and confirms return + restock on `O2`.
* **Then**: External Steadfast HTTP calls execute outside database transactions (`cod_amount = 0` BDT for paid `O2`, `851` BDT for unpaid `O3`) and record active shipments + `order_status = 'shipped'`. The bad-secret webhook returns `401 Unauthorized`, the duplicate replay returns `200 OK` without duplicate audit events, `O3` becomes `delivered` with `payment_status = 'unpaid'` until `"Mark COD Paid"` transitions it to `'paid'`, and `O2` becomes `returned` without auto-restocking until `"Confirm Return & Restock"` runs.

## Technical Plan (Architecture)

### 1. System Boundary, `proxy.ts` API Allowlist & Webhook Ingress

Gate 4 preserves Gate 1–3's host isolation across `<slug>.<ROOT_DOMAIN>` (storefront), `app.<ROOT_DOMAIN>` (dashboard), and `api.<ROOT_DOMAIN>` (machine-to-machine APIs), while closing an existing gap in `apps/web/src/proxy.ts` where `hostResult.kind === "api"` currently passes all `/api/*` paths without an allowlist. Consistent with [01-multi-tenant-rls.md](./01-multi-tenant-rls.md) and [03-haatghor-aura.md](./03-haatghor-aura.md), per-IP rate limiting stays at the Cloudflare/Traefik ingress layer and `apps/web/src/lib/valkey.ts` remains scoped strictly to `routing:host:*` host resolution.

```text
Buyer (<slug>.<ROOT_DOMAIN>)
  ├─► POST /api/storefront/checkout/cod|mfs ──► withTenant(tenantId) [FORCE RLS]
  └─► GET  /orders/[orderNumber]?token=...    ──► Non-streaming Route Handler (no-store, noindex)

Merchant (app.<ROOT_DOMAIN>)
  ├─► /orders, /orders/[orderId] (@media print) ──► requireMerchantSession(["owner","manager","packer"])
  ├─► POST /api/dashboard/orders/[orderId]/transition|dispatch|sync-tracking
  └─► /settings (profile: owner|manager; MFS & Courier secrets: owner only)

Steadfast Webhook (api.<ROOT_DOMAIN>)
  └─► POST /api/webhooks/courier/[provider]/[tenantId]
        1. proxy.ts: allowlist /api/health, /api/internal/*, /api/webhooks/* -> x-haatghor-surface: api (404 otherwise)
        2. Pre-DB route guards (before acquiring DB pool connection):
             ├─ x-haatghor-surface !== "api" or provider !== "steadfast" -> 404 (no-store)
             ├─ invalid UUID tenantId or missing/malformed Authorization: Bearer <non-empty> -> 401 (no-store)
             └─ raw body > 64 KB (65,536 bytes) -> 413 Payload Too Large (no-store)
        3. withTenant(tenantId) [haatghor_app, NOBYPASSRLS]:
             ├─ read tenant_courier_configs -> timingSafeEqual(sha256Digest(bearerToken), sha256DigestFromHex(webhook_secret_hash))
             ├─ unknown tenant / inactive config / hash mismatch -> uniform 401 Unauthorized (no-store)
             ├─ resolve order_id (unlocked lookup by consignment_id, fallback by invoice / order_number)
             │    ├─ active unexpired 'dispatching' lease -> 503 Service Unavailable (Retry-After: 5)
             │    └─ no matching shipment -> 200 OK (idempotent no-op)
             └─ lock orders FOR UPDATE -> lock shipments FOR UPDATE -> monotonic update + append order_events -> 200 OK
```

### 2. PostgreSQL 18 Schema Evolution, Forward Migrations (`0006_*`, `0007_*`) & `FORCE RLS`

All new tables use `uuidv7()` primary keys, `tenant_id uuid NOT NULL REFERENCES tenants(id)`, integer paisa money columns (`>= 0`), `createTenantRlsPolicies()`, composite `(tenant_id, ref_id)` foreign keys, and custom-SQL `ALTER TABLE ... FORCE ROW LEVEL SECURITY;` (paired with `packages/db/drizzle.config.ts` and `packages/db/src/schema/index.ts` registration).

1. **`tenant_profiles` (Modify):** Add optional `support_phone` (`text`, `CHECK (support_phone IS NULL OR support_phone ~ '^01[3-9][0-9]{8}$')`) and `store_address` (`text NOT NULL DEFAULT ''`) for BD invoice headers (falling back to `display_name` + `logo_key` when blank). Keep both fields out of storefront `CachedTenantProfile` (`apps/web/src/lib/tenant-profile-cache.ts`).
2. **`orders` (Modify via `DROP CONSTRAINT` + `ADD CONSTRAINT`):**
   * Expand `orders_payment_method_check` to `IN ('cod', 'manual_mfs')`.
   * Expand `orders_payment_status_check` to `IN ('unpaid', 'pending_verification', 'paid', 'rejected')`.
   * Expand `orders_order_status_check` to `IN ('pending', 'confirmed', 'packed', 'shipped', 'delivered', 'returned', 'cancelled')`.
   * Add `mfs_provider` (`text`), `mfs_receiver_number` (`text`), `mfs_sender_phone` (`text`), `mfs_trx_id` (`text`), `mfs_verified_at` (`timestamptz`), `mfs_verified_by` (`text REFERENCES public."user"(id) ON DELETE SET NULL`), and `restocked_at` (`timestamptz`).
   * Cross-column `CHECK`s:
     * `orders_payment_fulfillment_gate_check`: `(payment_method = 'cod' OR payment_status = 'paid' OR order_status IN ('pending', 'cancelled'))`.
     * `orders_cod_mfs_null_check`: when `payment_method = 'cod'`, `mfs_provider IS NULL AND mfs_receiver_number IS NULL AND mfs_sender_phone IS NULL AND mfs_trx_id IS NULL AND mfs_verified_at IS NULL AND mfs_verified_by IS NULL AND payment_status IN ('unpaid', 'paid')`.
     * `orders_manual_mfs_fields_check`: when `payment_method = 'manual_mfs'`, `total_paisa > 0`, `mfs_provider IN ('bkash', 'nagad', 'rocket')`, `mfs_receiver_number ~ '^01[3-9][0-9]{8}$'`, `mfs_sender_phone ~ '^01[3-9][0-9]{8}$'`, `mfs_trx_id = upper(btrim(mfs_trx_id))`, `mfs_trx_id ~ '^[A-Z0-9]{6,32}$'`, `payment_status IN ('pending_verification', 'paid', 'rejected')`, and `((payment_status = 'paid' AND mfs_verified_at IS NOT NULL) OR (payment_status <> 'paid' AND mfs_verified_at IS NULL AND mfs_verified_by IS NULL))`.
   * Partial unique index `orders_tenant_mfs_trx_unique`: `UNIQUE (tenant_id, mfs_provider, mfs_trx_id) WHERE mfs_trx_id IS NOT NULL AND payment_status <> 'rejected'` (prevents replay of verified/paid TrxIDs even after order cancellation, while allowing retry on merchant-rejected TrxIDs).
   * Composite query indexes: `(tenant_id, created_at DESC)`, `(tenant_id, order_status, created_at DESC)`, `(tenant_id, payment_status, created_at DESC)`, and `(tenant_id, customer_phone) WHERE payment_status = 'pending_verification' AND order_status <> 'cancelled'`.
3. **`tenant_payment_configs` (New):** `id` (`uuid DEFAULT uuidv7()`), `tenant_id` (`uuid NOT NULL REFERENCES tenants(id)`), `provider ('bkash' | 'nagad' | 'rocket')`, `account_number` (`^01[3-9][0-9]{8}$` — 11-digit BD mobile wallet numbers only, including Rocket), `account_type ('personal' | 'merchant' | 'agent')`, `instructions_en` (`text NOT NULL DEFAULT ''`), `instructions_bn` (`text NOT NULL DEFAULT ''`), `is_active` (`boolean NOT NULL DEFAULT true`), `created_at`, `updated_at`, `UNIQUE (tenant_id, provider)`.
4. **`tenant_courier_configs` (New):** `id` (`uuid DEFAULT uuidv7()`), `tenant_id` (`uuid NOT NULL REFERENCES tenants(id)`), `provider ('steadfast')`, `api_key_ciphertext` (`text NOT NULL`), `secret_key_ciphertext` (`text NOT NULL`), `api_key_last4` (`text NOT NULL`), `secret_key_last4` (`text NOT NULL`), `webhook_secret_hash` (`text NOT NULL`), `webhook_secret_last4` (`text NOT NULL`), `is_active` (`boolean NOT NULL DEFAULT true`), `created_at`, `updated_at`, `UNIQUE (tenant_id, provider)`, `UNIQUE (tenant_id, id)`.
5. **`shipments` (New):** `id` (`uuid DEFAULT uuidv7()`), `tenant_id` (`uuid NOT NULL REFERENCES tenants(id)`), `order_id` (`uuid NOT NULL`), `courier_config_id` (`uuid`, nullable), `provider ('steadfast')`, `status ('dispatching' | 'in_review' | 'pending' | 'in_transit' | 'partial_delivered' | 'hold' | 'delivered' | 'returned' | 'cancelled' | 'dispatch_failed')`, `dispatch_lease_expires_at` (`timestamptz`, nullable), `dispatch_lease_token` (`uuid`, nullable), `consignment_id` (nullable `text`), `tracking_code` (nullable `text`), `cod_amount_paisa` (`integer >= 0`), `provider_metadata_json` (`jsonb NOT NULL DEFAULT '{}'`), `last_webhook_at` (`timestamptz`), `last_synced_at` (`timestamptz`), `created_at`, `updated_at`.
   * Composite FK `(tenant_id, order_id) REFERENCES orders(tenant_id, id) ON DELETE CASCADE`.
   * Custom-SQL column-scoped composite FK `(tenant_id, courier_config_id) REFERENCES tenant_courier_configs(tenant_id, id) ON DELETE SET NULL (courier_config_id)` (omitted from Drizzle `foreignKey()` in `shipments.ts` so `0006` does not emit an un-scoped FK).
   * `CHECK ((status = 'dispatching' AND dispatch_lease_expires_at IS NOT NULL AND dispatch_lease_token IS NOT NULL) OR (status <> 'dispatching' AND dispatch_lease_expires_at IS NULL AND dispatch_lease_token IS NULL))`.
   * Partial unique indexes: `UNIQUE (tenant_id, order_id) WHERE status NOT IN ('cancelled', 'dispatch_failed')` and `UNIQUE (tenant_id, provider, consignment_id) WHERE consignment_id IS NOT NULL`.
6. **`order_events` (New, Append-Only):** `id` (`uuid DEFAULT uuidv7()`), `tenant_id` (`uuid NOT NULL REFERENCES tenants(id)`), `order_id` (`uuid NOT NULL`), `actor_type ('customer' | 'merchant' | 'webhook')`, `actor_user_id` (`text REFERENCES public."user"(id) ON DELETE SET NULL`, matching Better Auth `user.id`), `event_type` (`text NOT NULL`), `metadata_json` (`jsonb NOT NULL DEFAULT '{}'`), `created_at`. Composite FK `(tenant_id, order_id) REFERENCES orders(tenant_id, id) ON DELETE CASCADE`, plus `REVOKE UPDATE, DELETE ON TABLE "order_events" FROM "haatghor_app";`.

### 3. Dual-Axis State Machine, RBAC Matrix & Concurrency Rules

#### Allowed Transitions & Side Effects (`packages/shared/src/orders.ts`)

| Action / Trigger | Actor / Role | Preconditions | Atomic DB Effects |
| --- | --- | --- | --- |
| Place COD Order | `customer` | Valid cart + delivery rule | `payment_status='unpaid'`, `order_status='pending'`, decrement stock (`variantId ASC`), increment `coupons.used_count`, log `order_events` (`order_placed`) |
| Place Manual MFS Order | `customer` | `total_paisa > 0`, active provider, `< 3` pending for phone, unique active TrxID | Snapshot `mfs_receiver_number` from `tenant_payment_configs.account_number`, `payment_status='pending_verification'`, `order_status='pending'`, decrement stock (`variantId ASC`), increment `coupons.used_count`, log `order_events` (`order_placed`) |
| Verify MFS Payment | `owner \| manager` | `payment_method='manual_mfs'`, `payment_status='pending_verification'`, `order_status='pending'` | `payment_status='paid'`, `order_status='confirmed'`, set `mfs_verified_at/by`, log `order_events` |
| Reject MFS & Restock | `owner \| manager` | `payment_method='manual_mfs'`, `payment_status='pending_verification'`, `order_status='pending'` | `payment_status='rejected'`, `order_status='cancelled'`, null-safe restock (`restocked_at IS NULL`) |
| Confirm COD Order | `owner \| manager` | `payment_method='cod'`, `order_status='pending'` | `order_status='confirmed'`, log `order_events` |
| Mark Packed | `owner \| manager \| packer` | `order_status='confirmed'` AND (`payment_method='cod'` OR `payment_status='paid'`) | `order_status='packed'`, log `order_events` |
| Dispatch Steadfast | `owner \| manager` | `order_status='packed'` AND (`payment_method='cod'` OR `payment_status='paid'`) | Split TX1 -> HTTP -> TX2: create/update `shipments`, `order_status='shipped'` (or monotonic remote status on stale recovery), log `order_events` |
| Sync Tracking | `owner \| manager` | Existing `shipments` row (`consignment_id` or `'dispatching'`/`'dispatch_failed'` `order_number`) | Call `getTrackingStatus` outside TX -> lock `orders` then `shipments` -> apply monotonic `shipments <-> orders` update + `last_synced_at` |
| Webhook `in_review \| pending \| in_transit \| partial_delivered \| hold` | `webhook` | Active shipment, monotonic DAG check | Monotonically update `shipments.status`, update `last_webhook_at`, log `order_events` (`orders.order_status` stays `'shipped'`) |
| Webhook `delivered` | `webhook` | Active shipment, monotonic DAG check | `shipments.status='delivered'`, `order_status='delivered'` (COD `payment_status` stays `'unpaid'`) |
| Mark COD Paid | `owner \| manager` | `payment_method='cod'`, `payment_status='unpaid'`, `order_status='delivered'` | `payment_status='paid'`, log `order_events` |
| Webhook `returned` | `webhook` | Active shipment, monotonic DAG check | `shipments.status='returned'`, `order_status='returned'` (no auto-restock) |
| Webhook `cancelled` | `webhook` | Active shipment, monotonic DAG check | `shipments.status='cancelled'`, revert `orders.order_status='packed'` (enabling re-dispatch or `Cancel & Restock`), log `order_events` |
| Cancel & Restock | `owner \| manager` | `order_status IN ('pending','confirmed','packed')`, `payment_status <> 'pending_verification'`, `restocked_at IS NULL`, no shipment with `status NOT IN ('cancelled', 'dispatch_failed')` | Set `order_status='cancelled'`, stamp `restocked_at`, increment non-null `product_variants` (`variantId ASC`), `GREATEST(0, used_count - 1)` for non-null `coupon_id`, log `restocked_items` & `skipped_deleted_items` |
| Confirm Return & Restock | `owner \| manager` | `order_status='returned'`, `restocked_at IS NULL` | Stamp `restocked_at` (keeping `order_status='returned'`), increment non-null `product_variants` (`variantId ASC`), `GREATEST(0, used_count - 1)` for non-null `coupon_id`, log `restocked_items` & `skipped_deleted_items` |

#### Monotonic Shipment Status Precedence (`packages/shared/src/orders.ts`)
* Non-terminal monotonic graph: `dispatching` -> any tracked Steadfast status; `{in_review, pending, in_transit, hold, partial_delivered}` progress by rank (`in_review: 1`, `pending: 2`, `in_transit: 3`, `hold: 3`, `partial_delivered: 4`), allowing bidirectional updates between `in_transit` and `hold` (both rank `3`); terminal statuses `{delivered, returned, cancelled}` (rank `5`) never regress. Duplicate or lower-rank callbacks return `200 OK` without inserting duplicate `order_events`.

#### Checkout & Restock Lock Ordering (Deadlock Prevention)

1. **Unified Checkout Kernel (`packages/db/src/services/checkout.ts`):**
   * Reuse `normalizeBdPhone` / `bdPhoneSchema` (`packages/shared/src/storefront.ts`) for `customerPhone` and `mfsSenderPhone` (converting `+8801...` / `8801...` to `01[3-9][0-9]{8}`).
   * Keep `computeCanonicalPayloadHash` unchanged for `paymentMethod === "cod"` (preserving 100% compatibility with pre-Gate-4 `orders.payload_hash` retries); for `manual_mfs`, hash canonical JSON including `paymentMethod: "manual_mfs"`, `mfsProvider`, `mfsTrxId` (`trim().toUpperCase()`), and normalized `mfsSenderPhone`.
   * Acquire `pg_advisory_xact_lock(hashtext(tenantId), hashtext(idempotencyKey))`; check existing `(tenant_id, idempotency_key)` row (`200` on matching `payload_hash`, `409 IDEMPOTENCY_CONFLICT` on mismatch).
   * For `manual_mfs`: acquire `pg_advisory_xact_lock(hashtext(tenantId), hashtext('mfs_cap:' || normalizedCustomerPhone))`, load `tenant_payment_configs` for `(tenant_id, mfsProvider)` (`422 PAYMENT_METHOD_UNAVAILABLE` if missing/inactive), snapshot `account_number` into `mfs_receiver_number` server-side (never accepted from client input), and enforce `COUNT(*) < 3` on `(tenant_id, customer_phone) WHERE payment_status = 'pending_verification' AND order_status <> 'cancelled'` (rejecting the 4th concurrent open order with `429 PENDING_MFS_LIMIT`).
   * Execute `UNNEST` CTE stock decrement in `variantId ASC` order, enforce `total_paisa > 0` for `manual_mfs` (`422 ZERO_TOTAL_MFS_FORBIDDEN`), insert `orders`, `order_items`, and initial `order_events` (`order_placed`), and increment `coupons.used_count`. Catch `23505` on `orders_tenant_mfs_trx_unique` and throw `409 DUPLICATE_MFS_TRX_ID`.
2. **Global Lock Order Across Fulfillment, Sync & Webhooks (`packages/db/src/services/fulfillment.ts`, `courier.ts`):**
   * Always lock `orders` (`FOR UPDATE`) **before** locking `shipments` (`FOR UPDATE`), followed by `product_variants` (`variant_id ASC`), followed by `coupons` (`id = coupon_id`).
   * In `applyCourierWebhookEvent`, look up `order_id` without row locks first (by `(tenant_id, provider, consignment_id)`, falling back to `orders.order_number = invoice` if `shipments.status = 'dispatching'`), then lock `orders` (`FOR UPDATE`) -> `shipments` (`FOR UPDATE`).
   * In null-safe restocking, claim `UPDATE orders SET restocked_at = now(), ... WHERE tenant_id = $1 AND id = $2 AND restocked_at IS NULL RETURNING ...` (`409 ORDER_ALREADY_RESTOCKED` if already restocked), increment non-null `order_items.variant_id` rows ordered `variant_id ASC`, collect `variant_id IS NULL` rows into `skipped_deleted_items`, and decrement non-null `coupons.used_count = GREATEST(0, used_count - 1)`.

### 4. AES-256-GCM Secret Vault & `@haatghor/courier` Split Dispatch

* **Secret Vault (`packages/db/src/services/crypto-vault.ts`):** Uses `node:crypto` AES-256-GCM with fresh 12-byte random IVs, versioned payload format `v1:<iv_b64>:<tag_b64>:<ct_b64>`, and fixed **AAD = `${tenantId}:${provider}:v1`** so ciphertext cannot be transplanted across tenants or providers. Reads `COURIER_ENCRYPTION_KEY` (strictly validated as **64-char hex = 32 bytes**) and optional `COURIER_ENCRYPTION_KEY_PREVIOUS` (64-char hex) lazily inside functions (matching `receipt-token.ts` so `next build` needs no runtime secrets), attempting decryption with the current key first and falling back to `_PREVIOUS`. Exposes `hashWebhookSecret` (SHA-256 hex digest); webhook Bearer verification resides strictly on `CourierAdapter.verifyWebhook` (`@haatghor/courier`) to keep a single verifier boundary.
* **Owner Config Partial Updates & RBAC:** `tenant_courier_configs` stores `api_key_last4`, `secret_key_last4`, and `webhook_secret_last4`. Updates (`PUT`/`PATCH /api/dashboard/settings/courier`) allow optional `apiKey`, `secretKey`, and `webhookSecret` when an existing config row exists—preserving prior ciphertexts/hash for omitted fields—and `owner | manager` `GET` reads return masked hints only (`403` for `packer`; `owner`-only for mutations).
* **`@haatghor/courier` (`packages/courier`):** `server-only` package with zero `@haatghor/db` dependency, registered in `apps/web/next.config.ts` (`transpilePackages`), root `package.json`, and `eslint.config.mjs`. Exports `CourierAdapter` (`createConsignment`, `getTrackingStatus`, `verifyWebhook`) and `SteadfastCourierAdapter` using server-env `STEADFAST_API_BASE_URL` (default `https://portal.packzy.com/api/v1`; `http://127.0.0.1:4010/api/v1` in Playwright/CI; never stored in DB rows) and `AbortSignal.timeout(8000)`.
* **Split Dispatch & `cod_amount` Rounding:**
  * `cod_amount_paisa` is `0` when `payment_status === 'paid'`, else `Math.round(order.totalPaisa / 100) * 100`; Steadfast receives integer BDT (`cod_amount_paisa / 100`).
  * **TX 1 (`claimCourierDispatch`):** Lock `orders` (`FOR UPDATE`), verify `packed` + paid/COD, and lock any active `shipments` row (`status NOT IN ('cancelled')`):
    1. If active non-`'dispatching'`/`'dispatch_failed'` row exists, or if `status === 'dispatching'` with `dispatch_lease_expires_at > now()`, throw `409 SHIPMENT_ALREADY_ACTIVE`.
    2. If `status === 'dispatching'` with `dispatch_lease_expires_at <= now()`, **UPDATE** that row in place with a fresh `dispatch_lease_token = randomUUID()` and `dispatch_lease_expires_at = now() + interval '30 seconds'`, setting `needsReconcile = true`.
    3. If prior row is `'dispatch_failed'`, **UPDATE** (or insert new row while recording `needsReconcile = true`).
    4. Otherwise `INSERT` a new `'dispatching'` row with `dispatch_lease_token` and 30s expiry (`needsReconcile = false`). Decrypt credentials in memory and commit.
  * **External HTTP (`apps/web/src/lib/courier-dispatch.ts`):** If `needsReconcile === true`, call `getTrackingStatus` (`GET /status_by_invoice/{invoice}`) first: if Steadfast already holds a parcel, pass that result to TX 2; if Steadfast returns 404/not-found, call `createConsignment` (`POST /create_order` with `invoice: order.orderNumber`); if `getTrackingStatus` itself fails/times out, throw `502 COURIER_UPSTREAM_ERROR` leaving `'dispatching'` intact for safe retry after lease expiry. When calling `createConsignment`, deterministic 4xx rejection before parcel creation triggers `failCourierDispatch` (`shipments.status = 'dispatch_failed'`, returning `422`/`502`), whereas 5xx/8s timeouts leave `shipments.status = 'dispatching'` (`502 COURIER_UPSTREAM_ERROR`) so `Sync Tracking` or stale-lease recovery reconciles via `status_by_invoice`.
  * **TX 2 (`finalizeCourierDispatch`):** Lock `orders` (`FOR UPDATE`) then `shipments` (`FOR UPDATE`), fence on `shipments.status = 'dispatching' AND shipments.dispatch_lease_token = $token AND orders.order_status = 'packed'`, apply mapped remote status monotonically (clearing `dispatch_lease_expires_at = NULL`, `dispatch_lease_token = NULL`, transitioning `orders.order_status` monotonically from `'packed'` to `'shipped' | 'delivered' | 'returned' | 'packed'`), and append `order_events`.

### 5. Storefront, `'use cache'`, Dashboard Print & Error Handling

* **Storefront Payment Cache & Checkout:** Add `"payment"` to `TenantCacheScope` (`apps/web/src/lib/cache-invalidation.ts` + `apps/web/src/app/api/internal/revalidate/route.ts`). `getStorefrontPaymentConfigsCached(tenantId)` (`'use cache'`, tag `tenant:<id>:payment`) returns only active MFS display instructions. On `/checkout` (`checkout-form.tsx`), `"cod"` stays the default selected payment method (preserving Gate 3 E2E parity), `manual_mfs` disables automatically when `total_paisa === 0`, and MFS orders submit `POST /api/storefront/checkout/mfs`.
* **Receipt Route (`orders/[orderNumber]/route.ts`):** Extend `OrderReceiptRecord` (`packages/db/src/services/storefront.ts`) to read the latest non-cancelled/non-failed `shipments` row (`trackingCode`, `shipmentStatus`), update `STOREFRONT_COPY` (`packages/shared/src/storefront.ts`) and HTML rendering for dynamic `orderStatus`, `paymentMethod`, `paymentStatus`, masked MFS summary (`017••••5678`, `TRX••••BC1`), and `trackingCode`, preserving `Cache-Control: no-store, private`, `Referrer-Policy: no-referrer`, and `noindex`.
* **Dashboard Fulfillment, Print UI & Error Mapping:** Wrap `/orders` and `/orders/[orderId]` in `<Suspense>` for Next.js 16.5 `cacheComponents: true`. Add `Orders` to `NAV_ITEMS` in `DashboardShell`, `print:hidden` to `<aside>` and the suspended banner, and `print:p-0` to `<main>`; render a `@media print` BD invoice/packing slip (`80mm`/A4 compatible, displaying store name/logo/optional `support_phone`/`store_address`, `orderNumber`, date, buyer contact, zone/address, line items, waterfall totals, payment/MFS/COD status, and tracking code). In `settings/page.tsx`, allow `owner | manager` to edit store profile/theme/`support_phone`/`store_address`, render masked payment/courier status to `owner | manager` (`403`/hidden for `packer`), and restrict MFS/courier mutations to `owner`. Extend `handleDashboardError` (`apps/web/src/lib/dashboard-api.ts`) to map `AppError` to `noStoreJson({ error: error.message, code: error.code }, error.statusCode)` (matching `handleStorefrontError`).

## Alternatives Considered

### Alternative A: Include Redirect-Based BYOG Gateways (SSLCommerz / UddoktaPay / bKash PGW) in Gate 4
* **Pros**: Ships automated online card/wallet payments alongside Manual MFS in a single gate.
* **Cons**: Redirect gateways create an unpaid order window where buyers abandon browser tabs before IPN completion. Without Gate 5's `outbox_events` and BullMQ expiry reaper, pre-decrementing stock leaves abandoned inventory locked indefinitely, whereas deferring stock decrement until IPN causes oversells when two buyers pay for the last unit.
* **Reason for Rejection**: Redirect BYOG gateways belong in Gate 5 alongside `outbox_events` and BullMQ workers, while Gate 4 delivers Manual MFS + merchant fulfillment + Steadfast dispatch cleanly.

### Alternative B: Inline Steadfast HTTP Calls Inside `withTenant()`
* **Pros**: Eliminates the two-transaction split (`TX 1 -> HTTP -> TX 2`) and the `'dispatching'` lease columns on `shipments`.
* **Cons**: `haatghor_app` enforces `statement_timeout = '5000'` and `idle_in_transaction_session_timeout = '10000'` on a `max: 10` connection pool. Any slow Steadfast response aborts the transaction and starves storefront checkouts.
* **Reason for Rejection**: Splitting dispatch into two short target-`< 50ms` `withTenant()` transactions around the outbound HTTP call (`invoice: order.orderNumber`) preserves pool capacity and prevents timeout aborts.

### Alternative C: Global `SECURITY DEFINER` Consignment Lookup or Valkey Auth Cache for Webhooks
* **Pros**: Allows a single shared webhook URL without `[tenantId]` or offloads `webhook_secret_hash` lookups to Valkey.
* **Cons**: Global `SECURITY DEFINER` lookups bypass `FORCE ROW LEVEL SECURITY` (`NOBYPASSRLS`) across tenants, while caching `webhook_secret_hash` in Valkey introduces secret-revocation lag when `valkey.ts` fails open (`150ms` timeout).
* **Reason for Rejection**: Including `[tenantId]` in `POST /api/webhooks/courier/[provider]/[tenantId]` on `api.<ROOT_DOMAIN>` with synchronous pre-DB guards (surface, provider, UUID, `64 KB` cap, non-empty `Bearer` header) keeps secret validation strictly synchronous inside `withTenant(tenantId)` under `FORCE RLS`.

### Alternative D: Auto-Restock Inside Courier `returned` Webhooks & Auto-Mark COD `paid` on `delivered`
* **Pros**: Reduces manual clicks for merchants when couriers report deliveries or returns.
* **Cons**: Couriers mark parcels `returned` before physical inspection and delivery back to the merchant, so auto-restocking risks reselling damaged or missing goods. Similarly, BD couriers remit COD cash on a settlement cycle days after delivery; marking COD `paid` at delivery blurs cash-reconciliation accounting.
* **Reason for Rejection**: Requiring explicit merchant actions (`Confirm Return & Restock` and `Mark COD Paid`) preserves physical inventory accuracy and accurate BD COD cash tracking.

### Alternative E: Server-Side PDF Invoice Generation & S3 Archival
* **Pros**: Produces downloadable `.pdf` files archived in object storage.
* **Cons**: Introduces headless browser or PDF layout dependencies into `apps/web` and adds S3 write/cleanup overhead without a Gate 5 worker.
* **Reason for Rejection**: Chrome-free CSS `@media print` styling on `/orders/[orderId]` (`print:hidden` on `DashboardShell` chrome, `print:p-0` on `<main>`) supports `80mm` thermal and A4 BD packing slips with zero external dependencies.

### Alternative F: Dedicated Keyring Table & Encrypted Webhook Secret Storage
* **Pros**: Tracks per-key rotation metadata in PostgreSQL and encrypts all credential fields uniformly.
* **Cons**: Adds extra schema/migration complexity for one courier integration and forces AES-GCM decryption on every unauthenticated inbound webhook before verifying the Bearer token.
* **Reason for Rejection**: Using `COURIER_ENCRYPTION_KEY` + optional `COURIER_ENCRYPTION_KEY_PREVIOUS` (matching `receipt-token.ts`) with `v1:<iv>:<tag>:<ct>` ciphertexts (`AAD = ${tenantId}:${provider}:v1`) and SHA-256 `webhook_secret_hash` (`crypto.timingSafeEqual`) keeps rotation free of extra keyring tables and avoids decryption on webhook ingress.

## Non-Functional Requirements

* **Security & Privacy:**
  * AES-256-GCM encryption (`12-byte` random IV, fixed AAD `${tenantId}:${provider}:v1`) protects `tenant_courier_configs` (`api_key`, `secret_key`); `webhook_secret` is stored as SHA-256 `webhook_secret_hash` and verified via `CourierAdapter.verifyWebhook` using `crypto.timingSafeEqual`. Decrypted secrets never leave server-only services and are never returned in `GET` responses, RSC props, or structured logs.
  * `apps/web/src/proxy.ts` restricts `api.<ROOT_DOMAIN>` to `/api/health`, `/api/internal/*`, and `/api/webhooks/*`. Webhook handlers enforce surface (`404`), provider (`404`), UUID `tenantId` (`401`), body `<= 64 KB` (`413`), and non-empty `Authorization: Bearer` (`401`) before entering `withTenant(tenantId)`, returning uniform `401 Unauthorized` (`Cache-Control: no-store`) on invalid tenants/tokens.
  * All new tenant tables enforce `ENABLE` + `FORCE ROW LEVEL SECURITY` (`haatghor_app`, `NOBYPASSRLS`) and composite `(tenant_id, ref_id)` FKs; `order_events` revokes `UPDATE, DELETE` from `haatghor_app`; `owner`-only RBAC locks payment/courier config mutations.
* **Performance & Latency Targets ([DEC-ARCH-06](../DECISIONS.md#dec-arch-06-enforced-storefront-performance-budget--honest-ux)):**
  * Target: `CLS = 0.00` on `/checkout` via `'use cache'` MFS payout options (`tenant:<id>:payment`) and fixed-height selectors.
  * Target: `< 50ms` DB transactions inside `withTenant()` (with outbound Steadfast HTTP outside transactions via `AbortSignal.timeout(8000)`) and sub-50ms dashboard queue queries via composite indexes on `orders`.
* **Rollout & Rollback:**
  * Forward-only Drizzle (`0006_*`) and custom-SQL (`0007_*`) migrations under `haatghor_migrator` widen `orders` constraints without breaking Gate 3 COD rows (`payment_method = 'cod'`).
  * `COURIER_ENCRYPTION_KEY` (64-char hex), optional `COURIER_ENCRYPTION_KEY_PREVIOUS`, and `STEADFAST_API_BASE_URL` are documented in `.env.example` and configured in `.env.local`, `.github/workflows/ci.yml`, and `playwright.config.ts`.

## Risks & Mitigations

* **SIM-Rotation MFS Inventory Lockout Before Gate 5 Reaper:** Without an automated TTL expiry worker, attackers rotating distinct BD phone numbers with fake TrxIDs can lock `stock_qty` in `pending_verification`. *Mitigation:* Rely on edge WAF rate limiting at Cloudflare/Traefik, serialize a max of 3 open `pending_verification` orders per `(tenant_id, customer_phone)` (`429 PENDING_MFS_LIMIT`), highlight overdue `pending_verification` orders (`> 120 minutes` old) on `/orders`, and provide one-click `Reject MFS & Restock`.
* **Crash or Timeout Between Steadfast `create_order` and `TX 2` Commit:** A network timeout or 5xx after Steadfast creates a parcel leaves `shipments` in `'dispatching'`. *Mitigation:* Pass `invoice: order.orderNumber` to Steadfast, retain `'dispatching'` on timeouts/5xx with a 30-second `dispatch_lease_expires_at` + `dispatch_lease_token` fence, block `Cancel & Restock` (`409 SHIPMENT_ALREADY_ACTIVE`) while active/dispatching shipments exist, and reconcile via `status_by_invoice` in `Sync Tracking` or stale-lease retry.
* **Master Encryption Key Loss or Rotation:** Rotating `COURIER_ENCRYPTION_KEY` without retaining the prior key makes existing `tenant_courier_configs` unreadable. *Mitigation:* Support `COURIER_ENCRYPTION_KEY_PREVIOUS` fallback during decryption (matching `RECEIPT_TOKEN_SECRET_PREVIOUS`) and re-encrypt on credential save.
* **Duplicate or Out-of-Order Courier Webhooks:** Steadfast may retry or deliver stale status callbacks after an order is `delivered` or `cancelled`. *Mitigation:* Lock `orders` then `shipments` (`FOR UPDATE`) and enforce the monotonic `shipments` status DAG inside `withTenant()`, returning `200 OK` without duplicating `order_events` on stale or repeated callbacks.

## Detailed Implementation Plan

The work is partitioned into four incremental, buildable phases. Each phase leaves the workspace compiling and passes its targeted verification gate before starting the next phase.

### Phase 1: Shared Domain Contracts (`@haatghor/shared`) & Courier Adapter (`@haatghor/courier`)

**Target Files (Create / Modify):**
* `package.json` (**Modify**): Add `"@haatghor/courier": "workspace:*"` to root `devDependencies` so `tests/` resolves `@haatghor/courier` under pnpm strict `node_modules`.
* `eslint.config.mjs` (**Modify**): Extend `no-restricted-imports` rules to ban `@haatghor/db` and `@haatghor/db/*` (and `unstable_cache`) inside `packages/courier/**/*.{ts,tsx}`.
* `packages/shared/src/errors.ts` (**Modify**): Add domain error codes and HTTP status mappings to `AppErrorCode` / `StorefrontErrorCode`: `DUPLICATE_MFS_TRX_ID` (`409`), `PENDING_MFS_LIMIT` (`429`), `PAYMENT_METHOD_UNAVAILABLE` (`422`), `ZERO_TOTAL_MFS_FORBIDDEN` (`422`), `INVALID_ORDER_TRANSITION` (`409`), `ORDER_ALREADY_RESTOCKED` (`409`), `COURIER_CONFIG_MISSING` (`422`), `SHIPMENT_ALREADY_ACTIVE` (`409`), and `COURIER_UPSTREAM_ERROR` (`502`).
* `packages/shared/src/catalog.ts` (**Modify**): Extend `updateStoreProfileSchema` with optional `supportPhone` (nullable, normalizing `"" -> null` and validating via `bdPhoneSchema` when non-empty) and optional `storeAddress` (`z.string().trim().max(300)`).
* `packages/shared/src/orders.ts` (**Create**): Export `PAYMENT_METHODS` (`'cod' | 'manual_mfs'`), `MFS_PROVIDERS` (`'bkash' | 'nagad' | 'rocket'`), `PAYMENT_STATUSES` (`'unpaid' | 'pending_verification' | 'paid' | 'rejected'`), `ORDER_STATUSES` (`'pending' | 'confirmed' | 'packed' | 'shipped' | 'delivered' | 'returned' | 'cancelled'`), `SHIPMENT_STATUSES` (`'dispatching' | 'in_review' | 'pending' | 'in_transit' | 'partial_delivered' | 'hold' | 'delivered' | 'returned' | 'cancelled' | 'dispatch_failed'`), `ORDER_EVENT_ACTORS` (`'customer' | 'merchant' | 'webhook'`), `MFS_TRX_ID_REGEX` (`^[A-Z0-9]{6,32}$`), Zod schemas (`mfsCheckoutRequestSchema`, `paymentConfigUpsertSchema`, `courierConfigUpsertSchema`, `orderFilterQuerySchema`, `orderTransitionRequestSchema`), `validateOrderTransition(input)` (pure role + dual-axis precondition validator returning next `{ paymentStatus, orderStatus }` or throwing `AppError(409, "INVALID_ORDER_TRANSITION")`), monotonic shipment rank map (`canAdvanceShipmentStatus(current, next)`), `computeCourierCodAmountPaisa(totalPaisa, paymentStatus)`, and `maskMfsPhone` / `maskMfsTrxId` / `MFS_OVERDUE_THRESHOLD_MINUTES = 120`.
* `packages/shared/src/storefront.ts` (**Modify**): Add EN/BN copy for Manual MFS selector, sender phone vs. recipient phone labels, `DUPLICATE_MFS_TRX_ID`, `PENDING_MFS_LIMIT`, `ZERO_TOTAL_MFS_FORBIDDEN`, dynamic order/payment status labels, and courier tracking labels.
* `packages/shared/src/index.ts` (**Modify**): Re-export all new types, constants, schemas, and helpers from `packages/shared/src/orders.ts`.
* `packages/courier/package.json` (**Create**): Define `"name": "@haatghor/courier"`, `"private": true`, `"type": "module"`, `"exports": { ".": "./src/index.ts" }`, `"scripts": { "typecheck": "tsc --noEmit" }`, `"dependencies": { "@haatghor/shared": "workspace:*", "server-only": "0.0.1", "zod": "3.25.76" }`, `"devDependencies": { "@types/node": "^22.10.0" }`.
* `packages/courier/tsconfig.json` (**Create**): Extend `../../tsconfig.base.json`, set `"noEmit": true`, `"types": ["node"]`, `"include": ["src/**/*.ts"]`.
* `packages/courier/src/adapter.ts` (**Create**): Export `CourierAdapter` (`provider: "steadfast"`, `createConsignment(creds, input): Promise<ConsignmentResult>`, `getTrackingStatus(creds, query): Promise<TrackingStatusResult>`, `verifyWebhook(headers, rawBody, expectedSecretHash): WebhookVerificationResult`), `CourierCredentials`, `CreateConsignmentInput` (`invoice`, `recipientName`, `recipientPhone`, `recipientAddress`, `codAmountBdt`, `note`), `ConsignmentResult`, `TrackingStatusResult`, and `WebhookVerificationResult` (`{ valid: boolean; event?: { consignmentId: string | null; invoice: string | null; status: ShipmentStatus; trackingMessage: string | null; rawPayload: Record<string, unknown> } }`).
* `packages/courier/src/steadfast.ts` (**Create**): Implement `SteadfastCourierAdapter` using `STEADFAST_API_BASE_URL` (default `https://portal.packzy.com/api/v1`) or constructor `baseUrl` override, `AbortSignal.timeout(8000)`, `Api-Key` / `Secret-Key` headers, `POST /create_order`, `GET /status_by_invoice/{invoice}`, `GET /status_by_cid/{cid}`, Steadfast-to-`ShipmentStatus` normalization (`in_review`, `pending`, `hold`, `partial_delivered`, `delivered_approval_pending` -> `in_transit`, `delivered`, `cancelled_approval_pending` -> `in_transit`, `cancelled`, `returned`, `unknown` -> `in_transit`), and `verifyWebhook` (`sha256` of Bearer token vs. `expectedSecretHash` via `crypto.timingSafeEqual`).
* `packages/courier/src/index.ts` (**Create**): Export `CourierAdapter`, `SteadfastCourierAdapter`, and adapter DTO types.
* `tests/unit/gate4-orders-and-state-machine.test.ts` (**Create**): Unit tests for `validateOrderTransition`, monotonic shipment precedence, `computeCourierCodAmountPaisa`, Zod schemas, and masking helpers.
* `tests/unit/steadfast-courier.test.ts` (**Create**): Loopback `node:http` unit tests for `SteadfastCourierAdapter` covering `create_order`, `status_by_invoice`, 4xx vs 5xx/timeout errors, status mapping, and `verifyWebhook`.

**Phase 1 Checkpoint:** Run `pnpm typecheck && pnpm lint && pnpm test tests/unit/gate4-orders-and-state-machine.test.ts tests/unit/steadfast-courier.test.ts`.

---

### Phase 2: PostgreSQL 18 Schemas, Migrations (`0006_*`, `0007_*`), Crypto Vault & DB Services (`@haatghor/db`)

**Target Files (Create / Modify):**
* `packages/db/src/schema/tenant-profiles.ts` (**Modify**): Add `supportPhone` (`text`, `CHECK (support_phone IS NULL OR support_phone ~ '^01[3-9][0-9]{8}$')`) and `storeAddress` (`text NOT NULL DEFAULT ''`).
* `packages/db/src/schema/orders.ts` (**Modify**): Expand `orders_payment_method_check`, `orders_payment_status_check`, and `orders_order_status_check`; add `mfsProvider`, `mfsReceiverNumber`, `mfsSenderPhone`, `mfsTrxId`, `mfsVerifiedAt`, `mfsVerifiedBy` (`text`), `restockedAt`, cross-column `CHECK`s, `orders_tenant_mfs_trx_unique` partial unique index, and composite query indexes.
* `packages/db/src/schema/tenant-payment-configs.ts` (**Create**): Define `tenantPaymentConfigs` (`uuidv7()`, `tenant_id uuid NOT NULL REFERENCES tenants(id)`, `provider`, `accountNumber`, `accountType`, `instructionsEn`, `instructionsBn`, `isActive`, `UNIQUE (tenant_id, provider)`, `createTenantRlsPolicies`, `.enableRLS()`).
* `packages/db/src/schema/tenant-courier-configs.ts` (**Create**): Define `tenantCourierConfigs` (`uuidv7()`, `tenant_id uuid NOT NULL REFERENCES tenants(id)`, `provider`, `apiKeyCiphertext`, `secretKeyCiphertext`, `apiKeyLast4`, `secretKeyLast4`, `webhookSecretHash`, `webhookSecretLast4`, `isActive`, `UNIQUE (tenant_id, provider)`, `UNIQUE (tenant_id, id)`, `createTenantRlsPolicies`, `.enableRLS()`).
* `packages/db/src/schema/shipments.ts` (**Create**): Define `shipments` (`uuidv7()`, `tenant_id uuid NOT NULL REFERENCES tenants(id)`, `orderId`, `courierConfigId` nullable without Drizzle `foreignKey()` so `0007` adds column-scoped `ON DELETE SET NULL`, `provider`, `status`, `dispatchLeaseExpiresAt`, `dispatchLeaseToken`, `consignmentId`, `trackingCode`, `codAmountPaisa`, `providerMetadataJson`, `lastWebhookAt`, `lastSyncedAt`, composite FK to `orders(tenant_id, id) ON DELETE CASCADE`, lease `CHECK`, and partial unique indexes).
* `packages/db/src/schema/order-events.ts` (**Create**): Define `orderEvents` (`uuidv7()`, `tenant_id uuid NOT NULL REFERENCES tenants(id)`, `orderId`, `actorType`, `actorUserId` nullable `text` referencing `public."user"(id) ON DELETE SET NULL`, `eventType`, `metadataJson`, `createdAt`, composite FK to `orders(tenant_id, id) ON DELETE CASCADE`, `createTenantRlsPolicies`, `.enableRLS()`).
* `packages/db/src/schema/index.ts` (**Modify**) & `packages/db/drizzle.config.ts` (**Modify**): Register and export `tenant-payment-configs.ts`, `tenant-courier-configs.ts`, `shipments.ts`, and `order-events.ts` + inferred row types.
* `packages/db/drizzle/0006_gate4_payments_fulfillment_couriers.sql`, `packages/db/drizzle/meta/_journal.json`, `packages/db/drizzle/meta/0006_snapshot.json` (**Create / Update**): Generate via `drizzle-kit generate --name=gate4_payments_fulfillment_couriers` and verify explicit `ALTER TABLE "orders" DROP CONSTRAINT ...; ADD CONSTRAINT ...` statements for modified checks, plus `ENABLE ROW LEVEL SECURITY` and `createTenantRlsPolicies()` policies on all 4 new tables.
* `packages/db/drizzle/0007_gate4_rls_force_fks_and_revokes.sql`, `packages/db/drizzle/meta/_journal.json` (**Create / Update**): Generate via `drizzle-kit generate --custom --name=gate4_rls_force_fks_and_revokes` (with `--> statement-breakpoint` delimiters): `ALTER TABLE ... FORCE ROW LEVEL SECURITY` on `tenant_payment_configs`, `tenant_courier_configs`, `shipments`, and `order_events`; custom-SQL composite FK `orders(mfs_verified_by) REFERENCES public."user"(id) ON DELETE SET NULL` (if not emitted in `0006`), `shipments(tenant_id, courier_config_id) REFERENCES tenant_courier_configs(tenant_id, id) ON DELETE SET NULL (courier_config_id)`; and `REVOKE UPDATE, DELETE ON TABLE "order_events" FROM "haatghor_app";`.
* `packages/db/src/services/crypto-vault.ts` (**Create**): Export `encryptCourierSecret`, `decryptCourierSecret`, `hashWebhookSecret`, `getSecretLast4` (`64-char hex` `COURIER_ENCRYPTION_KEY` + optional `_PREVIOUS`, `v1:<iv>:<tag>:<ct>`, `AAD = ${tenantId}:${provider}:v1`).
* `packages/db/src/services/checkout.ts` (**Modify**): Extract shared internal checkout kernel `executeGuestOrderCheckout()`, keep `placeGuestCodOrder` backward-compatible on `payloadHash`, add `placeGuestManualMfsOrder` (`mfs_cap:` advisory lock `< 3` -> `429 PENDING_MFS_LIMIT`, server-side `mfs_receiver_number` snapshot, `422 PAYMENT_METHOD_UNAVAILABLE`, `422 ZERO_TOTAL_MFS_FORBIDDEN`, `409 DUPLICATE_MFS_TRX_ID` on `23505`), and insert `order_placed` into `order_events` for both COD and MFS orders.
* `packages/db/src/services/fulfillment.ts` (**Create**): Export `listMerchantOrders`, `getMerchantOrderDetail`, `transitionMerchantOrder` (handling `confirm`, `verify_mfs`, `reject_mfs`, `pack`, `cancel`, `confirm_return`, `mark_cod_paid` with global `orders -> shipments -> product_variants (ASC) -> coupons` lock order, `restocked_at IS NULL` atomic claim, null-safe skipped variant logging, and `order_events` append).
* `packages/db/src/services/courier.ts` (**Create**): Export `listTenantPaymentConfigsForDashboard`, `upsertTenantPaymentConfig`, `getTenantCourierConfigMasked`, `upsertTenantCourierConfig` (preserving omitted secrets on update), `claimCourierDispatch`, `finalizeCourierDispatch`, `failCourierDispatch`, `getCourierSyncContext`, `applyCourierTrackingSync`, and `applyCourierWebhookEvent` (unlocked `consignment_id` / `invoice` lookup -> `orders FOR UPDATE` -> `shipments FOR UPDATE` -> monotonic update).
* `packages/db/src/services/storefront.ts` (**Modify**): Extend `OrderReceiptRecord` and `getOrderReceiptByNumber` with active `shipments.trackingCode` / `shipmentStatus`, and export `listPublicTenantPaymentConfigs(tx, tenantId)`.
* `packages/db/src/services/store.ts` (**Modify**): Project and update `supportPhone` and `storeAddress` on `tenant_profiles`.
* `packages/db/src/service.ts` (**Modify**) & `packages/db/src/index.ts` (**Modify**): Re-export all new vault, fulfillment, courier, storefront, and store functions and schema types.
* `packages/db/scripts/seed-demo.ts` (**Modify**): Idempotently seed default `bKash` / `Nagad` `tenant_payment_configs` for `kalam` and `rodela`.
* `tests/unit/crypto-vault.test.ts` (**Create**): Unit tests for 64-hex key validation, AAD cross-tenant/provider tamper rejection, and `COURIER_ENCRYPTION_KEY_PREVIOUS` rotation fallback.
* `tests/rls/gate4-payments-fulfillment.test.ts` (**Create**): Real-Postgres tests (`haatghor_app` `NOBYPASSRLS`) verifying `FORCE RLS` across all 4 new tables, `REVOKE UPDATE/DELETE` on `order_events`, concurrent `< 3` MFS pending cap (3 succeed, 4th returns `429 PENDING_MFS_LIMIT`), TrxID duplicate `409` + retry after `rejected`, concurrent double-restock with `NULL` `variant_id`/`coupon_id`, Gate 3 COD idempotent retry parity, and `afterAll` cleanup via `migratorDb` (`order_events -> shipments -> orders -> tenant_*_configs -> tenants`).

**Phase 2 Checkpoint:** Run `pnpm db:migrate && pnpm db:seed:demo && pnpm typecheck && pnpm lint && pnpm test tests/unit tests/rls/gate4-payments-fulfillment.test.ts`.

---

### Phase 3: Web Layer, Proxy Allowlist, `'use cache'`, Dashboard UI & Webhook Ingress (`apps/web`)

**Target Files (Create / Modify):**
* `apps/web/package.json` (**Modify**) & `apps/web/next.config.ts` (**Modify**): Add `"@haatghor/courier": "workspace:*"` to dependencies and `"@haatghor/courier"` to `transpilePackages`.
* `apps/web/src/proxy.ts` (**Modify**): Add `isAllowedApiHostPath(pathname)` restricting `hostResult.kind === "api"` to `/api/health`, `/api/internal/*`, and `/api/webhooks/*` (`404` otherwise).
* `apps/web/src/lib/cache-invalidation.ts` (**Modify**) & `apps/web/src/app/api/internal/revalidate/route.ts` (**Modify**): Add `"payment"` to `TenantCacheScope` and revalidate Zod enum.
* `apps/web/src/lib/tenant-profile-cache.ts` (**Modify**): Confirm `CachedTenantProfile` omits `supportPhone` and `storeAddress` (zero storefront PII leak).
* `apps/web/src/lib/storefront-cache.ts` (**Modify**): Add `getStorefrontPaymentConfigsCached(tenantId)` (`"use cache"`, `cacheTag("tenant:" + tenantId + ":payment")`).
* `apps/web/src/lib/dashboard-api.ts` (**Modify**): Extend `handleDashboardError` to catch `AppError` and return `noStoreJson({ error: error.message, code: error.code }, error.statusCode)`.
* `apps/web/src/lib/courier-dispatch.ts` (**Create**): Orchestrate `claimCourierDispatch` (`TX 1`) -> `SteadfastCourierAdapter` (`status_by_invoice` reconciliation / `createConsignment`) -> `finalizeCourierDispatch` / `failCourierDispatch` (`TX 2`) and `syncShipmentTracking`.
* `apps/web/src/app/api/storefront/checkout/mfs/route.ts` (**Create**): Storefront `POST` route asserting `x-haatghor-surface === "storefront"` and calling `placeGuestManualMfsOrder`.
* `apps/web/src/app/hg-internal/sites/[tenantId]/[localePref]/checkout/page.tsx` (**Modify**) & `apps/web/src/app/hg-internal/sites/[tenantId]/[localePref]/_components/checkout-form.tsx` (**Modify**): Pass cached MFS configs to `<CheckoutForm>`, keep `"cod"` selected by default, disable `manual_mfs` at `৳0`, and show receiver wallet instructions + TrxID/sender phone inputs.
* `apps/web/src/app/hg-internal/sites/[tenantId]/[localePref]/orders/[orderNumber]/route.ts` (**Modify**): Render dynamic `orderStatus`, `paymentMethod`, `paymentStatus`, masked MFS summary, and `trackingCode` while preserving `RECEIPT_SECURITY_HEADERS`.
* `apps/web/src/app/api/dashboard/store/profile/route.ts` (**Modify**): Accept and persist `supportPhone` and `storeAddress` under existing `["owner", "manager"]` RBAC.
* `apps/web/src/app/api/dashboard/settings/payments/route.ts` (**Create**): `GET` (`owner | manager`) and `PUT` (`owner` only) for `tenant_payment_configs`, invalidating `["payment"]`.
* `apps/web/src/app/api/dashboard/settings/courier/route.ts` (**Create**): `GET` (`owner | manager`, masked hints only) and `PUT` (`owner` only, partial secret preservation) for `tenant_courier_configs`.
* `apps/web/src/app/api/dashboard/orders/route.ts` (**Create**): `GET` (`owner | manager | packer`) filtered/paginated order queue.
* `apps/web/src/app/api/dashboard/orders/[orderId]/route.ts` (**Create**): `GET` (`owner | manager | packer`) order detail + shipment + `order_events`.
* `apps/web/src/app/api/dashboard/orders/[orderId]/transition/route.ts` (**Create**): Consolidated `POST` endpoint (`confirm`, `verify_mfs`, `reject_mfs`, `pack`, `cancel`, `confirm_return`, `mark_cod_paid`) enforcing per-action `owner | manager | packer` RBAC via `requireMerchantSession(..., { isMutation: true })`.
* `apps/web/src/app/api/dashboard/orders/[orderId]/dispatch/route.ts` (**Create**) & `apps/web/src/app/api/dashboard/orders/[orderId]/sync-tracking/route.ts` (**Create**): `POST` (`owner | manager`, `{ isMutation: true }`) calling `courier-dispatch.ts`.
* `apps/web/src/app/hg-internal/dashboard/_components/dashboard-shell.tsx` (**Modify**): Add `/orders` to `NAV_ITEMS`, add `print:hidden` to `<aside>` and suspended banner, and `print:p-0` to `<main>`.
* `apps/web/src/app/hg-internal/dashboard/settings/page.tsx` (**Modify**), `_components/theme-settings-editor.tsx` (**Modify**), `_components/payment-settings-editor.tsx` (**Create**), `_components/courier-settings-editor.tsx` (**Create**): Add `supportPhone`/`storeAddress` to `ThemeSettingsEditor` (`owner | manager`), render masked MFS/courier editors to `owner` (read-only notice for `manager`, hidden/denied for `packer`).
* `apps/web/src/app/hg-internal/dashboard/orders/page.tsx` (**Create**), `_components/orders-queue-client.tsx` (**Create**), `orders/[orderId]/page.tsx` (**Create**), `_components/order-detail-client.tsx` (**Create**), `_components/order-print-invoice.tsx` (**Create**): Wrap dynamic pages in `<Suspense>`, display overdue (`> 120m`) `pending_verification` badges, action controls gated by role, and `@media print` BD invoice/packing slip.
* `apps/web/src/app/api/webhooks/courier/[provider]/[tenantId]/route.ts` (**Create**): Webhook `POST` handler enforcing pre-DB surface/provider/UUID/`64 KB`/Bearer guards and calling `applyCourierWebhookEvent` inside `withTenant(tenantId)`.
* `tests/cache/payment-cache-isolation.test.ts` (**Create**): Add cold-start 2-tenant `"payment"` cache isolation, `CachedTenantProfile` PII exclusion, and `POST /api/internal/revalidate` (`scope: "payment"`) verification.
* `tests/integration/steadfast-courier.test.ts` (**Create**): Loopback `node:http` + real-DB/route tests covering `proxy.ts` `api.<ROOT_DOMAIN>` allowlist, `> 64 KB` `413`, `401` anti-enumeration, split dispatch timeout + `status_by_invoice` reconciliation, `503` active-lease webhook retry, and monotonic stale webhook rejection.

**Phase 3 Checkpoint:** Run `pnpm typecheck && pnpm lint && pnpm build && pnpm test`.

---

### Phase 4: Playwright Loopback Stub, CI Wiring & Full E2E (`tests/e2e`, CI)

**Target Files (Create / Modify):**
* `.env.example` (**Modify**): Document `COURIER_ENCRYPTION_KEY`, `COURIER_ENCRYPTION_KEY_PREVIOUS`, and `STEADFAST_API_BASE_URL`.
* `.github/workflows/ci.yml` (**Modify**): Add deterministic job-level `COURIER_ENCRYPTION_KEY` (64-char hex) and `STEADFAST_API_BASE_URL=http://127.0.0.1:4010/api/v1` so `db:seed:demo`, `pnpm build`, `pnpm test`, and `pnpm test:e2e` share identical defaults.
* `tests/e2e/steadfast-stub.mjs` (**Create**): Zero-dependency Node HTTP loopback stub on `127.0.0.1:4010` serving `/health`, `POST /api/v1/create_order`, `GET /api/v1/status_by_invoice/:invoice`, and `GET /api/v1/status_by_cid/:cid`.
* `playwright.config.ts` (**Modify**): Configure Playwright's multi-`webServer` array to boot `tests/e2e/steadfast-stub.mjs` (`127.0.0.1:4010/health`) and `next start -p 3000` with `STEADFAST_API_BASE_URL=http://127.0.0.1:4010/api/v1` and `COURIER_ENCRYPTION_KEY` fallback.
* `tests/e2e/gate4-fulfillment.spec.ts` (**Create**): Mobile + desktop Playwright E2E suite (provisioning/cleaning temporary `manager`/`packer` members via auth/staff APIs and avoiding any imports from `@haatghor/db`, `@haatghor/storage`, or `@haatghor/courier`) covering: owner MFS + Steadfast setup, `manager`/`packer` `403` guards on `/settings`, `৳0` MFS disable, Manual MFS checkout (`O1` rejected/restocked, `O2` verified -> packed -> print view -> dispatched -> webhook `returned` -> `Confirm Return & Restock`), and COD checkout (`O3` confirmed -> packed -> dispatched -> webhook `delivered` -> `Mark COD Paid`), with zero console errors.

**Phase 4 Checkpoint:** Run `pnpm test:e2e` and `/egm-drift-report docs/designs/`.

### Verification Plan

* **Typecheck & Lint**: `pnpm typecheck` and `pnpm lint` pass with zero errors/warnings across all workspaces.
* **Unit, Real-Postgres RLS, Cache & Loopback HTTP Tests**: `pnpm test` passes all unit (`tests/unit/*`), `NOBYPASSRLS` RLS isolation & concurrency (`tests/rls/*`), 2-tenant `"payment"` cache isolation (`tests/cache/*`), and loopback Steadfast HTTP/webhook (`tests/integration/*`) suites.
* **End-to-End Browser Flow**: `pnpm test:e2e` passes all Gate 1–4 Playwright mobile + desktop flows against production `next build` + `next start` + `tests/e2e/steadfast-stub.mjs` with zero console errors.
* **Spec-to-Code Drift Check**: `/egm-drift-report docs/designs/` reports zero unresolved drift.
