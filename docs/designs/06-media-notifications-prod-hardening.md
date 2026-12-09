# Gate 6: Media WebP Transcoding, Async Notifications, Outbox Retention & Production Hardening

* **Author:** MD. Ahnaf Shahryar Nayem (@asnayem1122)
* **Status:** Approved
* **Date:** 2026-12-09

## Overview

Haatghor is organized across milestone gates:
* Gate 1 ([01-multi-tenant-rls.md](./01-multi-tenant-rls.md)) established subdomain and custom-domain routing (`proxy.ts`) alongside PostgreSQL 18 Row-Level Security (`tenants`, `domains`, `tenant_profiles`).
* Gate 2 ([02-merchant-guild.md](./02-merchant-guild.md)) built the merchant control plane (`app.<ROOT_DOMAIN>`), Better Auth organization RBAC (`owner > manager > packer`), catalog, search, and S3/MinIO uploads.
* Gate 3 ([03-haatghor-aura.md](./03-haatghor-aura.md)) delivered the bilingual (`EN`/`বাংলা`) storefront and Cash on Delivery (COD) checkout.
* Gate 4 ([04-payments-fulfillment-couriers.md](./04-payments-fulfillment-couriers.md)) added Manual Mobile Financial Services (MFS: `bKash`, `Nagad`, `Rocket`), merchant order fulfillment, print invoices, and Steadfast courier dispatch.
* Gate 5 ([05-byog-worker-domains.md](./05-byog-worker-domains.md)) introduced `outbox_events`, the `apps/worker` BullMQ runtime, Bring Your Own Gateway (BYOG) SSLCommerz payments, the automated Reservation Reaper (cancelling unpaid 20-minute BYOG holds), Instant Payment Notification (IPN) webhooks, and self-serve custom domains with `GET /api/internal/tls/ask`.

Gate 6 completes the asynchronous media/notification pipeline, outbox lifecycle retention, worker observability, storefront performance guardrails, and production container topology across four areas:

1. **Async `product_media` WebP Transcoding:** Merchants continue publishing uploaded product images immediately, while `apps/worker` transcodes raw uploads to optimized WebP objects in a dedicated media lane, updates `product_media`, invalidates `apps/web`'s catalog cache, and removes raw S3 objects only after revalidation succeeds. Store logos (`tenant_profiles.logo_key`) remain raw.
2. **Async Notifications (`@haatghor/notifications`) with Zero-PII Outbox Payloads:** A decoupled workspace package provides typed SSLWireless SMS and Resend Email HTTP adapters controlled by explicit `SMS_ENABLED` and `EMAIL_ENABLED` flags. `outbox_events.payload_json` holds only opaque identifiers; `apps/worker` hydrates live contact data at dispatch time, masks PII in logs, and removes Gate 2's plaintext invite URL log from `apps/web/src/lib/auth.ts`.
3. **Outbox Retention, Worker `/metrics` & `DEC-ARCH-06` Perf Guardrails:** A scheduled job prunes aged `completed` and `dead_letter` `outbox_events` rows through a `haatghor_migrator`-owned `SECURITY DEFINER` RPC while keeping `REVOKE DELETE` from `haatghor_app` intact. `apps/worker` exposes low-cardinality Prometheus text metrics (`GET /metrics`), and Playwright asserts deterministic storefront `CLS`, `.webp` delivery, JS transfer weight, and warmed `LCP` budgets against `next start`.
4. **Caddy On-Demand TLS Loopback & Production Docker/Valkey Topology:** `infra/caddy/Caddyfile` separates static platform site blocks (`<ROOT_DOMAIN>`, `www`, `app`, `api`) from the `:443` custom-domain `on_demand` block and bridges `/api/internal/tls/ask` through a container-local loopback proxy (`127.0.0.1:2020/ask`). Non-root multi-stage `node:26-bookworm-slim` Dockerfiles package `apps/web` and `apps/worker`, paired with `docker-compose.prod.yml` (isolated cache and queue Valkey instances), `docs/RUNBOOK.md`, and CI container build checks.

## The Problem

1. **Raw Product Images Increase Storefront Payload Size and Retain EXIF Metadata:** `POST /api/dashboard/media/confirm` accepts up to 5 MB JPEG, PNG, WebP, or AVIF uploads and makes them live immediately under Next.js `'use cache'` (`tenant:<id>:catalog`). Deleting or overwriting a raw S3 key before `apps/web`'s cache is invalidated causes broken storefront images; suffixing keys with `-opt.webp` fails the existing `<uuid>.<ext>` regex checks in PostgreSQL and `@haatghor/storage`; and running memory-heavy `sharp` decodes inside the same queue concurrency pool as payment reconciliation risks out-of-memory failures and payment starvation.
2. **Plaintext Staff Invite Logging & Missing Customer/Merchant Notifications:** `apps/web/src/lib/auth.ts` (`sendInvitationEmail`) logs plaintext `inviteUrl` capability links via `console.warn` outside `withTenant()` without resolving `organization.tenant_id`, while order placement, Manual MFS review, Steadfast shipment transitions, and late BYOG payments emit zero customer or owner notifications. Storing phone numbers, emails, or invite URLs in `outbox_events.payload_json` would persist PII in queue/DLQ storage, whereas branching on `NODE_ENV` to fake local delivery violates `AGENTS.md`.
3. **Unbounded `outbox_events` Growth, Opaque Worker State & Unchecked Storefront Budgets:** Migration `0009` revoked `DELETE` on `outbox_events` from `haatghor_app` with no pruning path or global timestamp partial indexes to stay within `haatghor_app`'s `5000ms` `statement_timeout`. Meanwhile, `apps/worker` exposes only `/healthz` and `/readyz` on `127.0.0.1:3001`, and [DEC-ARCH-06](../DECISIONS.md#dec-arch-06-enforced-storefront-performance-budget--honest-ux) (`CLS = 0.00`, `LCP < 1.5s`, `INP < 100ms`) has no automated Playwright regression check.
4. **Production Proxy, Internal Rewrite & Container Topology Gaps:** Caddy's `on_demand_tls { ask <url> }` issues plain `GET` requests without `Host` or `Authorization` headers, and loopback proxies emit `X-Forwarded-Host: 127.0.0.1:2020`, which `normalizeHost()` rejects as `400 ip_literal` under `TRUST_PROXY_HEADERS=true`. Similarly, Node's `globalThis.fetch()` strips `Host` on worker `POST /api/internal/revalidate` calls; `proxy.ts` `getInternalRewriteOrigin()` combines `x-forwarded-proto: https` with `HOSTNAME=0.0.0.0`, causing internal rewrites to resolve to `https://0.0.0.0:3000` and fail behind HTTPS termination; `apps/web/next.config.ts` lacks conditional `standalone` output; and `docker-compose.yml` shares one Valkey instance for both routing cache and BullMQ queues.

## Goals

* **Zero-Broken-Image Single-Key WebP Optimization:** Transcode `product_media` uploads asynchronously to fresh immutable `<uuid>.webp` keys (`maxWidth: 1200`, `quality: 80`, EXIF stripped) in a dedicated `apps/worker` media lane, update `product_media` atomically under `withTenant()`, revalidate `apps/web`'s catalog cache via `POST /api/internal/revalidate` before deleting the raw S3 key, and retain raw uploads as live fallback on permanent decode errors.
* **Decoupled, Zero-PII Async Notifications:** Deliver concise GSM-7 English SMS (`<= 160` chars) via SSLWireless and HTML-escaped transactional emails via Resend through `@haatghor/notifications`, gated by explicit `SMS_ENABLED` and `EMAIL_ENABLED` environment flags, storing only opaque IDs in `outbox_events`, masking PII in logs, and removing `console.warn(inviteUrl)` from `auth.ts` while preserving synchronous `201` `inviteUrl` return in `POST /api/dashboard/staff`.
* **Safe Outbox Retention, Low-Cardinality Metrics & Storefront Perf Gate:** Prune aged `completed` (`>= 7` days) and `dead_letter` (`>= 30` days) `outbox_events` rows via a `haatghor_migrator`-owned `SECURITY DEFINER` RPC scheduled on the existing maintenance queue, expose in-process counters/histograms and BullMQ queue counts on `GET /metrics`, immediately dead-letter non-retryable `4xx` notification failures, and enforce deterministic Playwright performance budgets (`CLS <= 0.01`, `.webp` PDP delivery, `<= 250 KiB` initial JS transfer, warmed CI `LCP < 2500ms`) against `next start`.
* **Production Container, Proxy & Dual-Valkey Hardening:** Fix `getInternalRewriteOrigin()` for `HOSTNAME=0.0.0.0` behind HTTPS Caddy, back `/api/internal/tls/ask` with Valkey host caching before PostgreSQL, separate Caddy static platform blocks from `:443` `on_demand` custom domains with `:2020/ask` header injection, ship non-root `node:26-bookworm-slim` Dockerfiles, `docker-compose.prod.yml`, and `docs/RUNBOOK.md`, and validate Docker builds and Caddyfile syntax in CI.

## Non-Goals

* **Distributed Multi-Replica `'use cache'` Handler:** `apps/web` remains single-replica for Next.js `'use cache'` (`revalidateTag` via `POST /api/internal/revalidate`).
* **Cloudflare / CDN Proxying in Front of S3/MinIO:** Direct S3/MinIO public URLs (`Cache-Control: immutable`) remain untouched; CDN edge rules are out of scope.
* **Responsive `<picture>` / `srcset` Image Ladders & Logo Transcoding:** `product_media` remains single-key (`storage_key` only), `tenant_profiles.logo_key` stays raw, and no dashboard `mediaStatus` UI/API display is added.
* **Merchant/Admin DLQ Inspection or Replay UI:** Operators inspect and replay `dead_letter` rows via documented `psql` queries in `docs/RUNBOOK.md`.
* **Automated Off-Site Backup Cron Containers:** `docs/RUNBOOK.md` documents `pg_dump`/restore and S3 backup procedures without adding scheduled backup containers.
* **Bundled Prometheus, Grafana, or OpenTelemetry Stacks:** `apps/worker` exposes `GET /metrics` and structured JSON logs without deploying external telemetry containers.

## Critical User Journeys (CUJs)

### CUJ 1: Immediate Product Image Publish & Uninterrupted Async WebP Replacement
* **Given**: Store `kalam` has a product `P1`. `apps/web`, `apps/worker`, and MinIO are running.
* **When**:
  1. `kalam`'s `owner` uploads a 3.2 MB `2400x3000` JPEG with EXIF metadata and calls `POST /api/dashboard/media/confirm`.
  2. Immediately after `confirm` returns `201`, a shopper loads `P1`'s Product Detail Page (PDP), caching the raw `.jpg` URL under `'use cache'`.
  3. `apps/worker` claims `media.product.optimize`, downloads the raw `.jpg`, transcodes via `sharp` to `1200x1500` WebP (`quality: 80`, EXIF stripped), uploads a fresh `<uuid>.webp` key with immutable caching headers, swaps `product_media.storage_key` (`media_status = 'optimized'`), calls `POST /api/internal/revalidate` (`Host: api.<ROOT_DOMAIN>`, `scope: 'catalog'`), and deletes the raw `.jpg` from MinIO only after `200 OK`.
  4. A merchant uploads a store brand logo (`purpose: "logo"`).
* **Then**: The shopper sees the image immediately at step 2 with zero broken URLs; after step 3, fresh PDP loads serve the `<uuid>.webp` key (`CLS <= 0.01`), `apps/worker` deletes the raw `.jpg` from MinIO, and the store logo (`purpose: "logo"`) remains un-transcoded in `tenant_profiles.logo_key`.

### CUJ 2: Media Failure Isolation, Mid-Flight Delete Cleanup & Revalidate Retry Idempotency
* **Given**: Three `media.product.optimize` events are queued for `apps/worker`: `M_corrupt` (valid 64-byte JPEG header followed by truncated bytes), `M_deleted` (merchant deletes the product before transcoding finishes), and `M_reval_retry` (revalidation returns `503` on attempt 1, then `200` on attempt 2).
* **When**: `apps/worker` processes each event on the `haatghor-media` lane.
* **Then**:
  1. On `M_corrupt`, `apps/worker` marks `product_media.media_status = 'failed'` inside `withTenant()` (retaining the raw `storage_key` live as fallback) and completes the outbox event without retrying.
  2. On `M_deleted`, `apps/worker` finds 0 matching rows during the compare-and-swap (CAS) update, deletes the newly uploaded `<uuid>.webp` from S3, and completes the outbox event without error.
  3. On `M_reval_retry`, `apps/worker` keeps the raw S3 object intact after attempt 1's `503`, detects `media_status === 'optimized'` (`storage_key !== rawStorageKey`) on attempt 2, skips `sharp`, retries `POST /api/internal/revalidate` (`200`), and deletes `rawStorageKey`. If the merchant deletes the product after the CAS update but before retry, `apps/worker` sees the missing row on retry and runs best-effort `deleteObject(rawStorageKey)` before completing the outbox event.

### CUJ 3: Zero-PII Async Customer SMS & Merchant Email Notifications
* **Given**: `SMS_ENABLED=true` and `EMAIL_ENABLED=true` point to local loopback stubs (`notifications-stub.mjs`). Store `kalam` has an active `owner` user with an email address.
* **When**:
  1. A guest places a COD order (`notification.order.placed`), a merchant verifies a Manual MFS order (`notification.order.payment_verified`), rejects another (`notification.order.payment_rejected`), dispatches a shipment transitioning into `shipped` (`notification.order.shipped`), a BYOG order triggers a late IPN after reaper cancellation (`notification.order.late_payment_flagged`), and the `owner` invites a new `manager` via `POST /api/dashboard/staff` (`notification.staff.invitation_created`).
  2. An operator inspects `outbox_events.payload_json` and `apps/worker` stdout logs.
* **Then**: `POST /api/dashboard/staff` returns `inviteUrl` synchronously in HTTP `201` while `console.warn` never logs `inviteUrl`. Every `outbox_events` row holds only opaque IDs (no phones, emails, names, or URLs). `apps/worker` dispatches 4 single-segment GSM-7 English SMS payloads (`<= 160` chars, `8801...` MSISDN, `<= 20`-char alphanumeric `csms_id`) to SSLWireless `/api/v3/send-sms` and 2 Resend emails (invite link to invitee; late-payment alert to `kalam`'s earliest `owner`), masks phones/emails in logs, and never triggers `notification.order.placed` for unpaid `pending_payment` BYOG orders.

### CUJ 4: Outbox Pruning, Worker Metrics & Storefront Performance Budget Gate
* **Given**: `outbox_events` contains `completed` rows `>= 7` days old, `completed` rows `< 7` days old, `dead_letter` rows `>= 30` days old, and `pending` rows.
* **When**:
  1. `apps/worker`'s daily maintenance scheduler runs `prune_old_outbox_events(7, 30, 1000)` as `haatghor_app`.
  2. An operator fetches `GET http://worker:3001/metrics`.
  3. CI runs `tests/e2e/perf-budget.spec.ts` against production `next start` on Desktop (`1280x720`) and Mobile (`390x844`) after priming `'use cache'` in an isolated context.
* **Then**: Direct `DELETE FROM outbox_events` as `haatghor_app` fails with permission denied, while `prune_old_outbox_events` deletes only aged `completed` (`>= 7d`) and `dead_letter` (`>= 30d`) rows; `/metrics` returns Prometheus text counters/histograms and BullMQ queue counts with zero tenant/PII labels; and Home + PDP pass `CLS <= 0.01`, `.webp` PDP delivery, initial JS transfer `<= 250 KiB (256_000 bytes)`, and warmed CI `LCP < 2500ms`.

### CUJ 5: Caddy On-Demand TLS Loopback & Non-Root Production Compose Boot
* **Given**: `docker-compose.prod.yml` boots `postgres`, `valkey-cache` (`allkeys-lru`), `valkey-queue` (`noeviction` + AOF), `web` (`NEXT_OUTPUT_STANDALONE=true`, `TRUST_PROXY_HEADERS=true`, `HOSTNAME=0.0.0.0`), `worker` (`WORKER_HOST=0.0.0.0`, `sharp` glibc), and `caddy`.
* **When**: Caddy terminates HTTPS for platform hosts (`<ROOT_DOMAIN>`, `www`, `app`, `api`) via static site blocks, receives an HTTPS handshake for verified custom domain `shop.kalambrand.example`, queries `http://127.0.0.1:2020/ask?domain=shop.kalambrand.example`, and forwards storefront/dashboard HTTPS requests (`X-Forwarded-Proto: https`) to `web:3000`.
* **Then**: Platform hosts obtain certificates without calling `/api/internal/tls/ask`; Caddy's `/ask` proxy injects `Host: api.<ROOT_DOMAIN>`, `X-Forwarded-Host: api.<ROOT_DOMAIN>`, and `Authorization: Bearer <INTERNAL_TLS_ASK_SECRET>`; `/api/internal/tls/ask` checks Valkey first (`status === "active"`) and returns `200 { allowed: true }`; public requests sanitize `X-Forwarded-Host {host}`; and `web`'s `proxy.ts` rewrites internally to `http://127.0.0.1:3000/hg-internal/...` without `https://0.0.0.0:3000` errors.

## Technical Plan (Architecture)

### 1. Worker Workload Bulkheading, `@haatghor/storage` & Media Transcoding Pipeline

```text
confirm/route.ts (withTenant)
  └─► INSERT product_media (raw, storage_key = <uuid_raw>.jpg) + INSERT outbox_events (media.product.optimize)
        │
        ▼ (pollOutboxAndDispatch — lane-separated slot budgets)
apps/worker
  ├─► BullMQ "haatghor-outbox" (concurrency: 5, lease: 60s)  ──► host invalidation, SSLCommerz reconcile, notification.*
  ├─► BullMQ "haatghor-media"  (concurrency: 2, lease: 120s) ──► media.product.optimize (sharp.concurrency(1), cache(false))
  └─► BullMQ "haatghor-reaper" (concurrency: 1, scheduler)   ──► job.name: reap-expired-byog-reservations (60s)
                                                                        | prune-old-outbox-events (24h)
```

* **Lane-Separated Claiming & Consolidated Maintenance Queue:** Preserve `claim_pending_outbox_events(p_limit, p_lease_seconds)` unchanged, and add `claim_pending_outbox_events_by_types(p_limit int, p_lease_seconds int, p_event_types text[])` (`SECURITY DEFINER`, `haatghor_migrator`-owned, scoping both pending claims and expired-lease `dead_letter` sweeps to `p_event_types`). `pollOutboxAndDispatch(outboxQueue, mediaQueue)` checks `outboxQueue.getJobCounts("wait", "active")` (`max: 5`, `OUTBOX_LEASE_SECONDS = 60`, non-media types) and `mediaQueue.getJobCounts("wait", "active")` (`max: 2`, `OUTBOX_MEDIA_LEASE_SECONDS = 120`, `["media.product.optimize"]`) independently. Consolidate the daily outbox retention job onto the existing `haatghor-reaper` queue (`upsertJobScheduler` dispatching by `job.name`). Add an explicit `default:` branch in `executeClaimedOutboxEvent()` calling `rescheduleOrDeadLetterOutboxEvent(..., { forceDeadLetter: true })` so unrecognized event types fail closed.
* **Extended `@haatghor/storage` (`packages/storage/src/adapter.ts`):**
  * Extend `StorageAdapter` with `getObject(key: string, maxBytes?: number): Promise<Uint8Array | null>` (catching `NoSuchKey`/`404` as `null`, streaming via `transformToWebStream()` and throwing `StorageObjectTooLargeError` if `ContentLength` or byte count exceeds `maxBytes` defaulting to `MAX_MEDIA_UPLOAD_BYTES`) and `putObject(req: PutObjectRequest): Promise<void>` (`{ key, body, contentType, cacheControl? }`).
  * Apply `AbortSignal.timeout(15_000)` to S3 commands (`headObject`, `getObjectRange`, `getObject`, `putObject`, `deleteObject`).
* **Idempotent `media.product.optimize` Lifecycle (`apps/worker/src/handlers/media.ts`):**
  * Outbox payload stores `{ mediaId, rawStorageKey, correlationId? }` (`dedupeKey: media:optimize:${mediaId}`).
  * **Step 1 (Initial Read inside `withTenant`):** Load `product_media` by `(tenantId, mediaId)`:
    * *Missing row:* Run best-effort `storage.deleteObject(rawStorageKey)` (ignoring 404) outside TX, mark outbox `completed`, and return.
    * *`media_status === 'optimized'` and `storage_key !== rawStorageKey`:* A previous attempt committed the key swap before revalidation or raw cleanup finished. Skip `sharp`, execute `revalidateTenantCatalog(tenantId)` (`node:http`/`node:https` `request()`, `AbortSignal.timeout(5_000)`), run best-effort `deleteObject(rawStorageKey)` only on `200`, and mark outbox `completed`.
    * *Any other `media_status !== 'raw'` or `storage_key !== rawStorageKey`:* Mark outbox `completed` as an idempotent no-op.
  * **Step 2 (Download & Transcode outside TX):** Call `storage.getObject(rawStorageKey, MAX_MEDIA_UPLOAD_BYTES)`. If `null` (`404`), `StorageObjectTooLargeError`, or a `sharp` decode/pixel-limit error occurs (`sharp(rawBuffer, { limitInputPixels: 40_000_000 }).rotate().resize({ width: 1200, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer()`), update `product_media.media_status = 'failed'` inside `withTenant()` (retaining `rawStorageKey` live) and complete the outbox event without throwing so BullMQ does not retry permanent media errors.
  * **Step 3 (Upload & CAS Swap):** Upload WebP bytes to a fresh `newKey = buildTenantStorageKey(tenantId, "product", "image/webp")` (`contentType: "image/webp"`, `cacheControl: "public, max-age=31536000, immutable"`). Inside `withTenant()`, run a CAS `UPDATE` fenced on `WHERE tenant_id = $tenantId AND id = $mediaId AND storage_key = $rawStorageKey AND media_status = 'raw'`. If 0 rows match, delete `newKey` outside TX (ignoring 404) before completing the outbox event.
  * **Step 4 (Revalidate-Before-Delete):** Call `POST ${WEB_INTERNAL_ORIGIN}/api/internal/revalidate` via `node:http`/`node:https` `request()` (preserving `Host: api.<ROOT_DOMAIN>`, `Authorization: Bearer <INTERNAL_REVALIDATE_SECRET>`, `x-correlation-id`, `{ tenantId, scope: "catalog" }`, `AbortSignal.timeout(5_000)`). Note: `api.<ROOT_DOMAIN>` (`x-haatghor-surface === 'api'`) is preserved as Gate 5's existing surface invariant on `/api/internal/*`, requiring `node:http` instead of `globalThis.fetch()` (which overwrites `Host`). On non-200/timeout, leave `rawStorageKey` intact and throw to trigger outbox backoff retry; on `200`, run best-effort `deleteObject(rawStorageKey)` and mark outbox `completed`.

### 2. `@haatghor/notifications`, Zero-PII Outbox Events & Better Auth / Order Integration

* **Shared Outbox Contract (`packages/shared/src/outbox.ts`):** Move `OUTBOX_EVENT_TYPES`, `OUTBOX_EVENT_STATUSES`, `OutboxEventType`, `OutboxEventStatus`, and `OutboxEventPayloadMap` out of `packages/shared/src/orders.ts` into `packages/shared/src/outbox.ts` (with `mediaStatusSchema`), and move `getBetterAuthBaseUrl(env)` into `packages/shared/src/routing.ts` (reused by `apps/web/src/lib/auth.ts`, `apps/web/src/app/api/dashboard/staff/route.ts`, and `apps/worker`). Re-export all symbols via `packages/shared/src/index.ts`.

| `outbox_events.event_type` | `payload_json` (Zero PII) | Channel & Adapter | Recipient & Hydration | Missing / Invalid Contact Behavior | `dedupe_key` Pattern |
| --- | --- | --- | --- | --- | --- |
| `notification.order.placed` | `{ orderId, correlationId? }` | SMS (`SslWirelessSmsAdapter`) | Customer `orders.customer_phone` (COD, Manual MFS, or BYOG when `paid`) | Log warning + mark `completed` | `notify:order_placed:${orderId}` |
| `notification.order.payment_verified` | `{ orderId, correlationId? }` | SMS (`SslWirelessSmsAdapter`) | Customer `orders.customer_phone` (Manual MFS `verify_mfs`) | Log warning + mark `completed` | `notify:payment_verified:${orderId}` |
| `notification.order.payment_rejected` | `{ orderId, correlationId? }` | SMS (`SslWirelessSmsAdapter`) | Customer `orders.customer_phone` (Manual MFS `reject_mfs`) | Log warning + mark `completed` | `notify:payment_rejected:${orderId}` |
| `notification.order.shipped` | `{ orderId, correlationId? }` | SMS (`SslWirelessSmsAdapter`) | Customer `orders.customer_phone` (`finalizeCourierDispatch`, `applyCourierTrackingSync`, `applyCourierWebhookEvent`) | Log warning + mark `completed` | `notify:order_shipped:${orderId}` |
| `notification.order.late_payment_flagged` | `{ orderId, correlationId? }` | Email (`ResendEmailAdapter`) | Store `owner` `user.email` (`organization.tenant_id` -> earliest `owner` `member`) | Log warning + mark `completed` | `notify:late_payment:${orderId}` |
| `notification.staff.invitation_created` | `{ invitationId, correlationId? }` | Email (`ResendEmailAdapter`) | Invitee `invitation.email` (checked `status === 'pending' && expiresAt > now()`) | Log warning + mark `completed` | `notify:staff_invite:${invitationId}` |

* **`@haatghor/notifications` Package (`packages/notifications`):**
  * `"server-only"`, zero `@haatghor/db` imports (ESLint `no-restricted-imports` override banning `@haatghor/db`, `@haatghor/db/*`, `next/cache` `unstable_cache`, and `@aws-sdk/*`).
  * Exports `SmsAdapter`, `EmailAdapter`, `NotificationError` (`{ retryable, statusCode?, code }`), `normalizeBdMsisdnTo880` (wrapping `normalizeBdPhone` + `BD_PHONE_REGEX` from `@haatghor/shared` and prepending `"88"`), `toSslWirelessCsmsId(outboxEventId)` (first 20 hex chars of `outboxEventId.replace(/-/g, "")`, matching `^[A-Za-z0-9]{1,20}$`), `maskEmail(email)`, `sanitizeGsm7Text` (stripping non-GSM-7 characters with `"Haatghor"` fallback for empty store names), and exact template builders:
    * **SMS Templates (English GSM-7, hard-truncated `<= 160` chars):**
      * `order.placed`: `[<Store>] Order <OrderNumber> confirmed. Total: BDT <TotalBdt>.`
      * `order.payment_verified`: `[<Store>] Payment verified for order <OrderNumber>.`
      * `order.payment_rejected`: `[<Store>] Payment rejected for order <OrderNumber>. Please check details or reorder.`
      * `order.shipped`: `[<Store>] Order <OrderNumber> shipped. Track: <trackingCode ?? consignmentId ?? "pending">.`
    * **Email Templates (HTML-escaped fields, `subject` / `html` / `text`):**
      * `order.late_payment_flagged`: Subject `[<Store>] Late payment alert for cancelled order <OrderNumber>`, body notifying owner that SSLCommerz IPN settled after reservation expiry (`BDT <TotalBdt>`) and linking to `app.<ROOT_DOMAIN>/orders/<orderId>`.
      * `staff.invitation_created`: Subject `[<Store>] You are invited as <role>`, body with `<baseUrl>/invite/<invitationId>` CTA.
  * **`SslWirelessSmsAdapter`:** `POST ${SMS_API_BASE_URL}/api/v3/send-sms` with `{ api_token: SMS_API_KEY, sid: SMS_SENDER_ID, msisdn, sms, csms_id }` (`AbortSignal.timeout(8000)`). Zod-validates `status === "SUCCESS"` and `status_code === 200`; classifies HTTP `4xx` (excluding `408`/`429`) or provider error codes (`400x`) as `{ retryable: false }`, and `429`/`5xx`/timeouts as `{ retryable: true }`.
  * **`ResendEmailAdapter`:** `POST ${EMAIL_API_BASE_URL}/emails` with `Authorization: Bearer ${EMAIL_API_KEY}`, `Idempotency-Key: ${outboxEventId}`, `{ from: EMAIL_FROM, to: [toEmail], subject, html, text }` (`AbortSignal.timeout(8000)`), classifying non-`408`/`429` `4xx` responses as `{ retryable: false }`.
  * **Channel Feature Flags & Force Dead-Letter:** `apps/worker/src/env.ts` validates `SMS_*` only when `SMS_ENABLED === "true"` and `EMAIL_*` only when `EMAIL_ENABLED === "true"` (never requiring notification credentials or `S3_*` when those paths are unused, preserving Gate 5 worker tests). When disabled (`"false"`), the worker logs `{ event: "notification_channel_disabled", channel, outboxEventId }` and calls `completeOutboxEvent`. When an active adapter throws `NotificationError` with `retryable === false`, `executeClaimedOutboxEvent` calls `rescheduleOrDeadLetterOutboxEvent(..., { forceDeadLetter: true })` to dead-letter on attempt 1.
* **Transactional Producers & Non-RLS Auth Hydration:**
  * Emit outbox events inside the existing `withTenant()` transactions across `checkout.ts` (`cod` / `manual_mfs` only), `payments.ts` (BYOG `paid` `order.placed` + `late_payment_flagged`), `fulfillment.ts` (`verify_mfs` / `reject_mfs`), and `courier.ts` (`previousOrderStatus !== "shipped" && nextOrderStatus === "shipped"` across `finalizeCourierDispatch`, `applyCourierTrackingSync`, and `applyCourierWebhookEvent`).
  * In `apps/web/src/lib/auth.ts`, `sendInvitationEmail` resolves `tenantId` via `@haatghor/db/auth` `getTenantIdByOrganizationId(data.organization.id)`, calls `withTenant(tenantId, (tx) => enqueueOutboxEvent(...))`, and deletes `console.warn(inviteUrl)`. (`POST /api/dashboard/staff` keeps returning `inviteUrl` in HTTP `201`.)
  * Add `getOrderNotificationContext(tx, tenantId, orderId)` in `packages/db/src/services/fulfillment.ts` (selecting `orders` + `tenant_profiles.display_name` + latest shipment excluding `'cancelled'` and `'dispatch_failed'`), plus `getOwnerEmailForTenant(tenantId)` (`ORDER BY member.created_at ASC LIMIT 1`) and `getPendingInvitationForTenant(tenantId, invitationId)` in `packages/db/src/auth.ts` (re-exported via `@haatghor/db/service`), strictly scoped by `organization.tenant_id = $tenantId`. If an order/invitation/contact is missing, expired, or unparseable, log a structured warning and complete the outbox event without dead-lettering.

### 3. Migrations (`0010_*`, `0011_*`), Outbox Retention, `/metrics` & `perf-budget.spec.ts`

* **Database Migrations:**
  * `0010_gate6_media_and_outbox_hardening.sql` (generated via `pnpm --filter @haatghor/db exec drizzle-kit generate --name=gate6_media_and_outbox_hardening`):
    * `product_media`: add `media_status text NOT NULL DEFAULT 'raw'` with `CHECK (media_status IN ('raw', 'optimized', 'failed'))`.
    * `outbox_events`: explicit `DROP CONSTRAINT "outbox_events_event_type_check"` + `ADD CONSTRAINT "outbox_events_event_type_check"` covering all 9 `OUTBOX_EVENT_TYPES`; add lane-separated poll indexes `outbox_events_pending_outbox_poll_idx` (`(next_attempt_at, created_at) WHERE status = 'pending' AND event_type <> 'media.product.optimize'`) and `outbox_events_pending_media_poll_idx` (`(next_attempt_at, created_at) WHERE status = 'pending' AND event_type = 'media.product.optimize'`); add partial retention indexes `outbox_events_completed_prune_idx` (`(processed_at) WHERE status = 'completed' AND processed_at IS NOT NULL`) and `outbox_events_dead_letter_prune_idx` (`(updated_at) WHERE status = 'dead_letter'`).
  * `0011_gate6_outbox_rpcs.sql` (generated via `pnpm --filter @haatghor/db exec drizzle-kit generate --custom --name=gate6_outbox_rpcs`):
    * Keep `REVOKE DELETE ON TABLE "outbox_events" FROM "haatghor_app"` intact.
    * Create `claim_pending_outbox_events_by_types(p_limit int, p_lease_seconds int, p_event_types text[])` and `prune_old_outbox_events(p_completed_days int DEFAULT 7, p_dead_letter_days int DEFAULT 30, p_batch_limit int DEFAULT 1000) RETURNS TABLE (completed_deleted int, dead_letter_deleted int)` (`OWNER TO "haatghor_migrator"`, `SECURITY DEFINER`, `SET search_path = pg_catalog, public`, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO "haatghor_app"`).
    * `prune_old_outbox_events` enforces `GREATEST(7, COALESCE(p_completed_days, 7))` and `GREATEST(30, COALESCE(p_dead_letter_days, 30))` retention floors (`processed_at <= now() - make_interval(days => v_completed_days)` for `completed`, `updated_at <= now() - make_interval(days => v_dead_letter_days)` for `dead_letter`) matching `0011_gate6_outbox_rpcs.sql` and `apps/worker/src/handlers/retention.ts`, and uses a combined `LEAST(GREATEST(1, COALESCE(p_batch_limit, 1000)), 5000)` PK-subquery limit (no `SKIP LOCKED`) to stay within `haatghor_app`'s `5000ms` `statement_timeout`.
* **Daily Retention & In-Process `GET /metrics`:**
  * `apps/worker` schedules `prune-old-outbox-events` (`every: WORKER_RETENTION_INTERVAL_MS`, default `86_400_000`) on `haatghor-reaper`, looping `prune_old_outbox_events(7, 30, 1000)` up to 20 batches until `completed_deleted + dead_letter_deleted < 1000`.
  * `apps/worker/src/health.ts` accepts `HealthServerDeps` (`{ queueRedis, cacheRedis, outboxQueue, mediaQueue, isWorkerActive, metricsRegistry }`), binds configurable `WORKER_HOST` (default `127.0.0.1`; `0.0.0.0` inside Compose private network), checks both `queueRedis` and `cacheRedis` in `/readyz`, logs a startup warning if `queueRedis` `maxmemory-policy` is not `noeviction` (when `CONFIG GET` is permitted), and serves `GET /metrics` (`text/plain; version=0.0.4`) using strictly in-process counters/histograms plus live BullMQ `getJobCounts("wait", "active")` (zero DB table scans, zero high-cardinality labels):
    * `haatghor_bullmq_jobs{queue="outbox|media",state="wait|active"}`
    * `haatghor_outbox_processed_total{event_type,outcome="completed|retried|dead_letter|disabled|noop"}`
    * `haatghor_media_transcode_duration_seconds` (histogram buckets `[0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30]`) & `haatghor_media_transcode_total{outcome="optimized|failed|noop_deleted"}`
    * `haatghor_reaper_expired_total` & `haatghor_outbox_pruned_total{status="completed|dead_letter"}`
* **Storefront Performance Budget (`tests/e2e/perf-budget.spec.ts`):**
  * Self-seeds a test product + `.webp` `product_media` object in MinIO/PostgreSQL (`DATABASE_MIGRATOR_URL` helper in test fixture, cleaned up in `afterAll`), relying on storefront CSS `aspect-[4/5]` containers (`images: { unoptimized: true }`) to hold layout box height (`CLS <= 0.01`).
  * Primes `'use cache'` via a separate HTTP fetch/context before launching a fresh incognito `BrowserContext` (so Chromium `.js` `transferSize > 0` is measured accurately) across Desktop (`1280x720`) and Mobile (`390x844`) on Storefront Home and PDP.
  * Asserts `CLS <= 0.01`, `.webp` `currentSrc` on PDP, initial JS `transferSize <= 256_000` bytes (`250 KiB`), and warmed CI `LCP < 2500ms` (with `LCP < 1500ms` as the production 4G target in `DEC-ARCH-06`), printing per-resource diagnostics on failure.

### 4. Caddy Loopback `/ask`, Proxy Rewrite Fix & Production Docker Topology

* **Proxy & TLS Ask Fixes:**
  * `apps/web/src/proxy.ts`: export `getInternalRewriteOrigin(port?: string)` returning `` `http://${hostname === "0.0.0.0" ? "127.0.0.1" : hostname}:${port}` `` so Next.js 16.5 `standalone` (`HOSTNAME=0.0.0.0`) behind HTTPS Caddy always executes an internal App Router rewrite rather than hitting `https://0.0.0.0:3000`.
  * `apps/web/src/app/api/internal/tls/ask/route.ts`: query `getCachedHostResolution(hostResult.hostname)` (`apps/web/src/lib/valkey.ts`, preserving existing `300s` hit and `30s` miss TTLs) before falling back to PostgreSQL, explicitly verifying `cacheLookup.tenant.status === "active"` on cache hits (`403` for `suspended`).
  * `infra/caddy/Caddyfile`:
    * Global `on_demand_tls { ask http://127.0.0.1:2020/ask }`.
    * Explicit static HTTPS site blocks for `{$ROOT_DOMAIN}`, `www.{$ROOT_DOMAIN}`, `app.{$ROOT_DOMAIN}`, and `api.{$ROOT_DOMAIN}` reverse-proxying to `web:3000` with `header_up X-Forwarded-Host {host}` (so platform hosts never depend on `/api/internal/tls/ask` and client `X-Forwarded-Host` cannot spoof `TRUST_PROXY_HEADERS=true`).
    * Catch-all `:443` custom-domain block with `tls { on_demand }` and `reverse_proxy web:3000 { header_up X-Forwarded-Host {host} }`.
    * Container-internal loopback block `http://127.0.0.1:2020` (`bind 127.0.0.1`, `handle /ask` -> `rewrite * /api/internal/tls/ask` -> `reverse_proxy web:3000` setting `header_up Host api.{$ROOT_DOMAIN}`, `header_up X-Forwarded-Host api.{$ROOT_DOMAIN}`, and `header_up Authorization "Bearer {$INTERNAL_TLS_ASK_SECRET}"`; `404` otherwise).
* **Standalone Next.js & `node:26-bookworm-slim` Dockerfiles:**
  * `apps/web/next.config.ts`: use conditional spread `...(process.env.NEXT_OUTPUT_STANDALONE === "true" ? { output: "standalone" as const } : {})` (satisfying `tsconfig.base.json`'s `exactOptionalPropertyTypes: true`) and `outputFileTracingRoot: path.resolve(import.meta.dirname, "../..")`.
  * `apps/web/Dockerfile` (`node:26-bookworm-slim`): multi-stage build passing non-secret placeholder build args/envs for `next build` (`NEXT_OUTPUT_STANDALONE=true`), copying `.next/standalone`, `.next/static` -> `apps/web/.next/static`, and `public` -> `apps/web/public`, running `CMD ["node", "apps/web/server.js"]` as non-root `node` user (`HOSTNAME=0.0.0.0`, `PORT=3000`, `HEALTHCHECK` on `/api/health`).
  * `apps/worker/Dockerfile` (`node:26-bookworm-slim`): multi-stage build running `pnpm --filter @haatghor/worker build` (`--external:sharp --external:@aws-sdk/*`) and `pnpm --legacy deploy --filter @haatghor/worker --prod /prod/worker`, copying `apps/worker/dist/index.js` -> `/prod/worker/dist/index.js`, and running as non-root `node` user (`WORKER_HOST=0.0.0.0`, `WORKER_PORT=3001`, `HEALTHCHECK` on `/readyz`). Neither runtime image receives `DATABASE_MIGRATOR_URL` or `DATABASE_ADMIN_URL`.
  * `docker-compose.prod.yml`: runs `postgres` (`postgres:18-alpine`), `migrate` (one-shot `haatghor_migrator`), `valkey-cache` (`valkey/valkey:9.2-alpine`, `--maxmemory 256mb --maxmemory-policy allkeys-lru`), `valkey-queue` (`valkey/valkey:9.2-alpine`, `--appendonly yes --maxmemory-policy noeviction`), `web`, `worker` (`SMS_ENABLED=${SMS_ENABLED:-false}`, `EMAIL_ENABLED=${EMAIL_ENABLED:-false}`, port `3001` internal-only), and `caddy` (`caddy:2-alpine`, ports `80`/`443`).
  * `docs/RUNBOOK.md`: documents required production env validation (including non-empty `INTERNAL_TLS_ASK_SECRET` and `https://` `BETTER_AUTH_URL`), `haatghor_migrator` migration order, Valkey eviction checks, `/metrics` inspection, `dead_letter` `psql` queries/requeue SQL, and `pg_dump`/S3 backup & restore steps.

## Alternatives Considered

### Alternative A: Suffixing Optimized Keys with `...-opt.webp`
* **Pros:** Makes optimized keys visually identifiable in raw S3 listings without querying Postgres.
* **Cons:** Violates `product_media_storage_key_check` (`packages/db/src/schema/product-media.ts`) and `isValidTenantStorageKey()` (`packages/storage/src/magic-bytes.ts`), both of which require `<uuid>.(jpg|jpeg|png|webp|avif)`.
* **Reason for Rejection:** Minting a fresh `<uuid>.webp` key via `buildTenantStorageKey(tenantId, "product", "image/webp")` preserves existing DB and storage regex constraints unchanged and supports immutable `Cache-Control` headers.

### Alternative B: Client-Side Canvas WebP Compression Instead of Worker `sharp`
* **Pros:** Eliminates `sharp` native binaries, worker-to-web `/api/internal/revalidate` calls, and `media_status` schema state.
* **Cons:** Offloads encoding to variable merchant mobile devices and cannot re-optimize or strip EXIF from direct API uploads.
* **Reason for Rejection:** Server-side `sharp` applies uniform max-1200px WebP transcoding and metadata stripping to all valid uploads regardless of client.

### Alternative C: Multi-Width `<picture>` / `srcset` Image Ladders
* **Pros:** Serves smaller thumbnails in catalog grids vs. full-width images on PDP.
* **Cons:** Requires multi-column or JSONB variant keys in `product_media`, multi-object S3 deletion, and storefront `<picture>` rewrites.
* **Reason for Rejection:** Single-key 1200px WebP delivers the bulk of payload reduction while keeping `product_media` single-key and backward-compatible.

### Alternative D: Using `globalThis.fetch()` for Worker -> Web Revalidation
* **Pros:** Zero `node:http` boilerplate.
* **Cons:** Per the Fetch specification, `Host` is a forbidden header in Undici/Node `fetch()`, so `Host: api.<ROOT_DOMAIN>` is silently overwritten to `web:3000`, breaking Gate 5's `proxy.ts` `api` surface guard on `/api/internal/*`.
* **Reason for Rejection:** Preserving Gate 5's existing `api.<ROOT_DOMAIN>` surface invariant on `/api/internal/revalidate` without weakening `proxy.ts` requires `node:http`/`node:https` `request()` so `Host: api.<ROOT_DOMAIN>` is transmitted on the wire.

### Alternative E: Relaxing `/api/internal/tls/ask` Security Instead of Caddy `:2020/ask`
* **Pros:** Lets Caddy call `http://web:3000/api/internal/tls/ask` directly without an internal loopback server block.
* **Cons:** Weakens `api.<ROOT_DOMAIN>` surface enforcement (`x-haatghor-surface === 'api'`) and Bearer authentication established in Gate 5.
* **Reason for Rejection:** Caddy's internal `127.0.0.1:2020/ask` loopback proxy preserves `/api/internal/tls/ask` unchanged while injecting `Host`, `X-Forwarded-Host`, and `Authorization`.

### Alternative F: Sharing One Valkey Instance for Cache and BullMQ
* **Pros:** One fewer container in `docker-compose.prod.yml`.
* **Cons:** `allkeys-lru` cache eviction corrupts BullMQ job locks/queues, whereas `noeviction` stalls host-cache writes when memory fills.
* **Reason for Rejection:** Isolating `valkey-cache` (`allkeys-lru`) and `valkey-queue` (`noeviction` + AOF) matches `apps/worker`'s existing `VALKEY_URL` / `VALKEY_QUEUE_URL` separation.

## Non-Functional Requirements

* **Security & Privacy:**
  * Zero PII in `outbox_events.payload_json` or `dedupe_key`; `apps/worker` hydrates contact details live at dispatch time via `withTenant(tenantId)` or tenant-scoped `organization.tenant_id` auth joins.
  * `apps/web/src/lib/auth.ts` removes `console.warn(inviteUrl)`; worker logs mask phones via `maskMfsPhone` and emails via `maskEmail`, and never log `inviteUrl`, `SMS_API_KEY`, `EMAIL_API_KEY`, or `INTERNAL_TLS_ASK_SECRET`.
  * `REVOKE DELETE ON TABLE "outbox_events" FROM "haatghor_app"` remains enforced; `claim_pending_outbox_events_by_types` and `prune_old_outbox_events` run strictly as `haatghor_migrator`-owned `SECURITY DEFINER` RPCs with `SET search_path = pg_catalog, public` and `REVOKE ALL FROM PUBLIC`.
  * Both production Docker containers run as non-root `node` UID and never receive `DATABASE_MIGRATOR_URL` or `DATABASE_ADMIN_URL`.
* **Performance & Scalability ([DEC-ARCH-06](../DECISIONS.md#dec-arch-06-enforced-storefront-performance-budget--honest-ux)):**
  * Production storefront target: `LCP < 1.5s` on 4G, `CLS = 0.00`, `INP < 100ms`. CI Playwright budget gates deterministically on `CLS <= 0.01`, `.webp` PDP delivery, initial JS transfer `<= 250 KiB (256_000 bytes)`, and warmed CI `LCP < 2500ms`.
  * `apps/worker` isolates `haatghor-media` (concurrency `2`, `sharp.concurrency(1)`, `sharp.cache(false)`, `limitInputPixels: 40_000_000`) from `haatghor-outbox` (concurrency `5`), bounds S3 (`15s`), revalidate (`5s`), and notification (`8s`) HTTP calls, and uses `LIMIT 1000` indexed batches in `prune_old_outbox_events` to stay within `haatghor_app`'s `5000ms` `statement_timeout`.
* **Rollout, Backward Compatibility & Rollback:**
  * Rollout order: apply `0010` + `0011` (`pnpm --filter @haatghor/db db:migrate`), deploy `apps/worker` (supporting all 9 event types + `default:` error handler), then deploy `apps/web` producers.
  * Rollback: set `SMS_ENABLED=false` / `EMAIL_ENABLED=false` or stop `apps/web` producers first, drain pending queue items, and retain expanded `outbox_events_event_type_check` values while historical Gate 6 rows exist.

## Risks & Mitigations

* **Revalidate or S3 Delete Failure Mid-Optimize:** If the CAS update commits `storage_key = newKey` and `revalidate` fails, retrying `media.product.optimize` detects `media_status === 'optimized'` + `storage_key !== rawStorageKey`, skips `sharp`, retries `/api/internal/revalidate`, and deletes `rawStorageKey` only on `200`. If the row was deleted mid-flight, `apps/worker` deletes `newKey` (if not committed) or `rawStorageKey` (if committed) before completing the outbox event.
* **Staff Invite Enqueue Failure After Auth Insert:** `sendInvitationEmail` executes after Better Auth commits the `invitation` row outside `withTenant()`; if `enqueueOutboxEvent` fails, `POST /api/dashboard/staff` returns `500` leaving a pending `invitation` without an outbox email (operators/owners can cancel and re-invite).
* **Caddy `/ask` Host Rejection & Public Spoofing Under `TRUST_PROXY_HEADERS=true`:** Static platform site blocks bypass `/api/internal/tls/ask`, public `reverse_proxy` blocks enforce `header_up X-Forwarded-Host {host}`, `:2020/ask` overrides both `Host` and `X-Forwarded-Host` to `api.{$ROOT_DOMAIN}`, and Valkey host caching shields PostgreSQL from repeated SNI probes.
* **BD SMS Non-Standard `200 OK` Errors & Retry Cost:** `SslWirelessSmsAdapter` validates `status === "SUCCESS"` and `status_code === 200` with Zod, marking `4xx` / invalid MSISDN failures `{ retryable: false }` so `rescheduleOrDeadLetterOutboxEvent(..., { forceDeadLetter: true })` dead-letters them on attempt 1, while sending `<= 20`-char alphanumeric `csms_id` and sanitized `<= 160`-char GSM-7 text.
* **Decompression Bombs & `sharp` Native ABI Mismatch:** `sharp(..., { limitInputPixels: 40_000_000 })` + `getObject` `5 MB` cap rejects image bombs as `media_status = 'failed'`; `node:26-bookworm-slim` (`glibc`) Dockerfiles with `pnpm --legacy deploy --prod` and a CI `docker run ... import('sharp')` smoke check verify `sharp` loads and processes images on Node 26.

## Detailed Implementation Plan

The work is structured into four incremental, buildable phases. Each phase passes its verification checkpoint before starting the next.

### Phase 1: Shared Outbox/Notification Contracts, `@haatghor/notifications` & `@haatghor/storage`

**Target Files (Create / Modify):**
* `packages/shared/src/outbox.ts` (**Create**), `packages/shared/src/orders.ts` (**Modify**), `packages/shared/src/routing.ts` (**Modify**), `packages/shared/src/index.ts` (**Modify**):
  * Define `OUTBOX_EVENT_TYPES`, `OUTBOX_EVENT_STATUSES`, `OutboxEventType`, `OutboxEventStatus`, `OutboxEventPayloadMap` (adding `"media.product.optimize"` and the 6 `"notification.*"` zero-PII event types), and `mediaStatusSchema` (`z.enum(["raw", "optimized", "failed"])`) in `packages/shared/src/outbox.ts`.
  * Define `getBetterAuthBaseUrl(env)` in `packages/shared/src/routing.ts` (`BETTER_AUTH_URL` trimmed without trailing slash, else `http://app.${ROOT_DOMAIN || "localhost:3000"}`).
  * Re-export all exported outbox, media-status, and auth-URL symbols from `packages/shared/src/index.ts` and remove duplicate outbox definitions from `orders.ts`.
* `packages/storage/src/adapter.ts` (**Modify**), `packages/storage/src/index.ts` (**Modify**):
  * Add `PutObjectRequest` and `StorageObjectTooLargeError`; extend `StorageAdapter` and `S3StorageAdapter` with `getObject(key, maxBytes = MAX_MEDIA_UPLOAD_BYTES): Promise<Uint8Array | null>` (catching `NoSuchKey`/`404` as `null`, enforcing byte cap on `ContentLength` and `transformToWebStream()`) and `putObject(req)`, applying `AbortSignal.timeout(15_000)` to S3 commands.
* `packages/notifications/package.json` (**Create**), `packages/notifications/tsconfig.json` (**Create**), `packages/notifications/src/adapter.ts` (**Create**), `packages/notifications/src/sms-sslwireless.ts` (**Create**), `packages/notifications/src/email-resend.ts` (**Create**), `packages/notifications/src/templates.ts` (**Create**), `packages/notifications/src/index.ts` (**Create**):
  * `package.json`: `"name": "@haatghor/notifications"`, `"private": true`, `"type": "module"`, `"exports": { ".": "./src/index.ts" }`, `"scripts": { "typecheck": "tsc --noEmit" }`, `"dependencies": { "@haatghor/shared": "workspace:*", "server-only": "0.0.1", "zod": "3.25.76" }`, `"devDependencies": { "@types/node": "^22.10.0" }`. `tsconfig.json`: extends `../../tsconfig.base.json`, `"noEmit": true`, `"types": ["node"]`, `"include": ["src/**/*.ts"]`.
  * Implement `SmsAdapter`, `EmailAdapter`, `NotificationError` (`retryable`), `normalizeBdMsisdnTo880` (via `normalizeBdPhone` + `BD_PHONE_REGEX`), `toSslWirelessCsmsId` (20 hex chars), `maskEmail`, `sanitizeGsm7Text`, `SslWirelessSmsAdapter`, `ResendEmailAdapter`, and the GSM-7 SMS (`<= 160`-char) + HTML-escaped Email templates.
* `eslint.config.mjs` (**Modify**), `package.json` (**Modify**), `pnpm-lock.yaml` (**Modify**):
  * Add `"@haatghor/notifications": "workspace:*"` to root `devDependencies` and add an ESLint `no-restricted-imports` override for `packages/notifications/**/*.{ts,tsx}` banning `@haatghor/db`, `@haatghor/db/*`, `next/cache` (`unstable_cache`), and `@aws-sdk/*`.
* `tests/unit/gate6-notifications.test.ts` (**Create**) & `tests/unit/storage-object-ops.test.ts` (**Create**):
  * Loopback `node:http` unit tests under `tests/unit/` for `SslWirelessSmsAdapter` (success, `200`-with-error-body, `4xx` non-retryable, `5xx`/timeout retryable, `8801` normalization, 20-char `csms_id`, GSM-7 sanitization & `<= 160`-char truncation), `ResendEmailAdapter` (`Idempotency-Key`, HTML escaping, error classification), `maskEmail`; and loopback `node:http` S3 stub tests for `getObject`/`putObject`/`deleteObject`/`maxBytes` (with real-MinIO `getObject`/`putObject`/`deleteObject` running in `tests/integration/gate6-worker-media-notifications.test.ts`).

**Phase 1 Checkpoint:** Run `pnpm typecheck && pnpm lint && pnpm test tests/unit/gate6-notifications.test.ts tests/unit/storage-object-ops.test.ts`.

---

### Phase 2: PostgreSQL 18 Migrations (`0010_*`, `0011_*`) & `@haatghor/db` Services

**Target Files (Create / Modify):**
* `packages/db/src/schema/product-media.ts` (**Modify**) & `packages/db/src/schema/outbox-events.ts` (**Modify**):
  * Add `mediaStatus` (`text("media_status").notNull().default("raw")`, `CHECK (media_status IN ('raw', 'optimized', 'failed'))`) on `product_media`.
  * Expand `outbox_events_event_type_check` to include all 9 `OUTBOX_EVENT_TYPES`, add lane-separated partial poll indexes (`outbox_events_pending_outbox_poll_idx`, `outbox_events_pending_media_poll_idx`), and add partial retention indexes (`outbox_events_completed_prune_idx`, `outbox_events_dead_letter_prune_idx`).
* `packages/db/drizzle/0010_gate6_media_and_outbox_hardening.sql` (**Create**), `packages/db/drizzle/0011_gate6_outbox_rpcs.sql` (**Create**), `packages/db/drizzle/meta/_journal.json` (**Modify**), `packages/db/drizzle/meta/0010_snapshot.json` (**Create**), `packages/db/drizzle/meta/0011_snapshot.json` (**Create**):
  * Generate `0010` via `pnpm --filter @haatghor/db exec drizzle-kit generate --name=gate6_media_and_outbox_hardening` (verifying explicit `DROP CONSTRAINT` + `ADD CONSTRAINT` for `outbox_events_event_type_check`).
  * Generate `0011` via `pnpm --filter @haatghor/db exec drizzle-kit generate --custom --name=gate6_outbox_rpcs` (with `--> statement-breakpoint` delimiters) defining `claim_pending_outbox_events_by_types(p_limit int, p_lease_seconds int, p_event_types text[])` and `prune_old_outbox_events(p_completed_days int DEFAULT 7, p_dead_letter_days int DEFAULT 30, p_batch_limit int DEFAULT 1000) RETURNS TABLE (completed_deleted int, dead_letter_deleted int)` (`OWNER TO "haatghor_migrator"`, `SECURITY DEFINER`, `SET search_path = pg_catalog, public`, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO "haatghor_app"`).
* `packages/db/src/auth.ts` (**Modify**), `packages/db/src/services/catalog.ts` (**Modify**), `packages/db/src/services/outbox.ts` (**Modify**), `packages/db/src/services/checkout.ts` (**Modify**), `packages/db/src/services/payments.ts` (**Modify**), `packages/db/src/services/fulfillment.ts` (**Modify**), `packages/db/src/services/courier.ts` (**Modify**), `packages/db/src/service.ts` (**Modify**), `packages/db/src/index.ts` (**Modify**):
  * `auth.ts`: add `getTenantIdByOrganizationId`, `getPendingInvitationForTenant`, and `getOwnerEmailForTenant` (`ORDER BY member.created_at ASC LIMIT 1`, strictly joined on `organization.tenant_id = $tenantId`).
  * `catalog.ts`: add `getProductMediaForOptimization`, `markProductMediaOptimizedCas`, and `markProductMediaFailed`.
  * `fulfillment.ts`: add `getOrderNotificationContext(tx, tenantId, orderId)` (filtering active `shipments` excluding `'cancelled'` and `'dispatch_failed'`), and enqueue `notification.order.payment_verified` (`notify:payment_verified:${orderId}`) / `notification.order.payment_rejected` (`notify:payment_rejected:${orderId}`) inside `transitionMerchantOrder`.
  * `outbox.ts`: add `claimPendingOutboxEventsByTypes`, `pruneOldOutboxEvents`, and optional `{ forceDeadLetter?: boolean }` on `rescheduleOrDeadLetterOutboxEvent`.
  * `checkout.ts` (`executeGuestOrderCheckout` for `cod`/`manual_mfs` only), `payments.ts` (`applySslCommerzValidation` for BYOG `paid` `order.placed` + `late_payment_flagged`), and `courier.ts` (`finalizeCourierDispatch`, `applyCourierTrackingSync`, and `applyCourierWebhookEvent` when `previousOrderStatus !== "shipped" && nextOrderStatus === "shipped"`, `dedupeKey: notify:order_shipped:${orderId}`): enqueue zero-PII notification events inside `withTenant()`. Re-export new functions in `service.ts` and `index.ts`.
* `tests/rls/gate6-outbox-media-notifications.test.ts` (**Create**):
  * Real-Postgres tests (`haatghor_app` `NOBYPASSRLS`) verifying `product_media` `media_status` CHECKs & CAS fence, zero-PII notification enqueues across COD/MFS/BYOG/courier/late-IPN paths, `forceDeadLetter` on `rescheduleOrDeadLetterOutboxEvent`, `REVOKE DELETE` enforcement alongside `prune_old_outbox_events` (`>= 7d` / `>= 30d`), `claim_pending_outbox_events_by_types`, and `organization.tenant_id`-scoped auth lookups.

**Phase 2 Checkpoint:** Run `pnpm --filter @haatghor/db db:migrate && pnpm typecheck && pnpm lint && pnpm test tests/rls/gate6-outbox-media-notifications.test.ts`.

---

### Phase 3: `apps/worker` Media/Notification/Metrics/Retention & `apps/web` Proxy/TLS/Staff Fixes

**Target Files (Create / Modify):**
* `pnpm-workspace.yaml` (**Modify**), `apps/worker/package.json` (**Modify**), `pnpm-lock.yaml` (**Modify**):
  * Add `sharp: true` to `pnpm-workspace.yaml` `allowBuilds`.
  * Add `sharp`, `@haatghor/storage`, `@haatghor/notifications`, and `@aws-sdk/client-s3` / `@aws-sdk/s3-request-presigner` to `apps/worker/package.json`, and update `build` with `--external:sharp --external:@aws-sdk/*` (preventing CJS dynamic `require("node:crypto")` errors from `@aws-sdk/*` inside ESM bundles).
* `apps/worker/src/env.ts` (**Create**), `apps/worker/src/metrics.ts` (**Create**), `apps/worker/src/revalidate.ts` (**Create**), `apps/worker/src/handlers/media.ts` (**Create**), `apps/worker/src/handlers/notifications.ts` (**Create**), `apps/worker/src/handlers/retention.ts` (**Create**), `apps/worker/src/handlers/outbox.ts` (**Modify**), `apps/worker/src/health.ts` (**Modify**), `apps/worker/src/index.ts` (**Modify**):
  * Conditional startup validation in `env.ts` (`SMS_*` only if `SMS_ENABLED === "true"`, `EMAIL_*` only if `EMAIL_ENABLED === "true"`, lazy S3/revalidate lookup, `getBetterAuthBaseUrl` fallback).
  * Partition `OUTBOX_STANDARD_EVENT_TYPES` (8 non-media types, `haatghor-outbox`, concurrency `5`, lease `60s`) and `OUTBOX_MEDIA_EVENT_TYPES` (`["media.product.optimize"]`, `haatghor-media`, concurrency `2`, lease `120s`, `sharp.concurrency(1)`, `sharp.cache(false)`), updating `pollOutboxAndDispatch(outboxQueue, mediaQueue)` and adding `default:` `forceDeadLetter` handling in `executeClaimedOutboxEvent`.
  * Consolidate daily `prune-old-outbox-events` scheduler onto `haatghor-reaper`, implement `node:http`/`node:https` `revalidateTenantCatalog(tenantId)` (`Host: api.<ROOT_DOMAIN>`, `AbortSignal.timeout(5_000)`), idempotent media transcode + missing-row `deleteObject(rawStorageKey)` + `StorageObjectTooLargeError` -> `failed`, PII-masked notification dispatch, configurable `WORKER_HOST`, `cacheRedis` check in `/readyz`, and `HealthServerDeps` + in-process Prometheus `GET /metrics`.
* `apps/web/src/app/api/dashboard/media/confirm/route.ts` (**Modify**), `apps/web/src/app/api/dashboard/staff/route.ts` (**Modify**), `apps/web/src/lib/auth.ts` (**Modify**), `apps/web/src/proxy.ts` (**Modify**), `apps/web/src/app/api/internal/tls/ask/route.ts` (**Modify**), `apps/web/next.config.ts` (**Modify**):
  * Enqueue `media.product.optimize` inside `confirm/route.ts`'s `withTenant()` TX for `purpose === "product"` only.
  * Reuse `getBetterAuthBaseUrl` from `@haatghor/shared` in `auth.ts` and `staff/route.ts`; update `sendInvitationEmail` in `auth.ts` to enqueue `notification.staff.invitation_created` inside `withTenant(tenantId)` and delete `console.warn(inviteUrl)`.
  * Export `getInternalRewriteOrigin` in `proxy.ts` returning `` `http://${hostname === "0.0.0.0" ? "127.0.0.1" : hostname}:${port}` ``; add Valkey `getCachedHostResolution` / `setCachedHostHit` / `setCachedHostMiss` (`status === "active"` check on hit) in `/api/internal/tls/ask`; use conditional spread for `NEXT_OUTPUT_STANDALONE=true` + `outputFileTracingRoot` in `next.config.ts`.
* `tests/integration/gate5-worker-byog-domains.test.ts` (**Modify**) & `tests/integration/gate6-worker-media-notifications.test.ts` (**Create**):
  * Add `"sharp"` to inline `esbuild` `external` in `gate5-worker-byog-domains.test.ts`.
  * Create self-contained integration test (`node:http` mocks for SSLWireless/Resend/Revalidate) covering `sharp` transcode + EXIF strip + `Host: api.<ROOT_DOMAIN>` revalidate + delete-after-200 + retain-raw-on-500 + mid-flight delete cleanup + corrupt/`StorageObjectTooLargeError` `failed` fallback, SMS/Email dispatch + `SMS_ENABLED=false`, `/metrics`, `/api/internal/tls/ask` Valkey hit/suspended check, and exported `getInternalRewriteOrigin` under `HOSTNAME=0.0.0.0` + `x-forwarded-proto: https`.

**Phase 3 Checkpoint:** Run `pnpm typecheck && pnpm lint && pnpm build && pnpm test`.

---

### Phase 4: Production Dockerfiles, Compose, Caddyfile, Runbook, Perf Budget & E2E CI

**Target Files (Create / Modify):**
* `apps/web/Dockerfile` (**Create**), `apps/worker/Dockerfile` (**Create**), `.dockerignore` (**Create**), `infra/caddy/Caddyfile` (**Create**), `docker-compose.prod.yml` (**Create**), `docs/RUNBOOK.md` (**Create**):
  * `apps/web/Dockerfile` (`node:26-bookworm-slim`): non-secret placeholder build args for `next build` (`NEXT_OUTPUT_STANDALONE=true`), copy `.next/standalone`, `apps/web/.next/static`, and `apps/web/public` (if present), `CMD ["node", "apps/web/server.js"]`, non-root `node` UID.
  * `apps/worker/Dockerfile` (`node:26-bookworm-slim`): `pnpm --filter @haatghor/worker build`, `pnpm --legacy deploy --filter @haatghor/worker --prod /prod/worker`, `COPY --from=builder /app/apps/worker/dist/index.js /prod/worker/dist/index.js`, `CMD ["node", "dist/index.js"]`, non-root `node` UID.
  * `infra/caddy/Caddyfile`: global `on_demand_tls { ask http://127.0.0.1:2020/ask }`, static site blocks for `{$ROOT_DOMAIN}`, `www.{$ROOT_DOMAIN}`, `app.{$ROOT_DOMAIN}`, `api.{$ROOT_DOMAIN}` (`header_up X-Forwarded-Host {host}`), `:443` `on_demand` block (`header_up X-Forwarded-Host {host}`), and `:2020/ask` loopback header injector (`bind 127.0.0.1`).
  * `docker-compose.prod.yml`: `postgres`, `migrate`, `valkey-cache` (`allkeys-lru`), `valkey-queue` (`noeviction` + AOF), `web`, `worker` (`SMS_ENABLED=${SMS_ENABLED:-false}`, `EMAIL_ENABLED=${EMAIL_ENABLED:-false}`), `caddy`.
  * `docs/RUNBOOK.md`: production env validation (`INTERNAL_TLS_ASK_SECRET`, `https://` `BETTER_AUTH_URL`, `SMS_API_KEY -> api_token`, `SMS_SENDER_ID -> sid`), `haatghor_migrator` sequence, Valkey eviction checks, `GET /metrics`, `dead_letter` `psql` queries/requeue SQL, and `pg_dump`/S3 backup & restore procedures.
* `.env.example` (**Modify**), `.github/workflows/ci.yml` (**Modify**), `playwright.config.ts` (**Modify**):
  * Document new env vars in `.env.example`.
  * Add `tests/e2e/notifications-stub.mjs` (`127.0.0.1:4030/health`) `webServer` entry and local fallback defaults (`SMS_ENABLED`, `EMAIL_ENABLED`, `SMS_API_BASE_URL`, `EMAIL_API_BASE_URL`, `INTERNAL_REVALIDATE_SECRET`, `WEB_INTERNAL_ORIGIN`, `S3_*`, `BETTER_AUTH_URL`, `ROOT_DOMAIN`) in `playwright.config.ts`; set CI env vars and add `docker build` (`apps/web/Dockerfile`, `apps/worker/Dockerfile`), `docker run --rm ... node -e "import('sharp').then(m => m.default({ create: { width: 10, height: 10, channels: 3, background: '#000' } }).webp().toBuffer())"`, and `caddy validate --config infra/caddy/Caddyfile` steps in `.github/workflows/ci.yml`.
* `tests/e2e/notifications-stub.mjs` (**Create**), `tests/e2e/gate6-media-notifications.spec.ts` (**Create**), `tests/e2e/perf-budget.spec.ts` (**Create**):
  * `notifications-stub.mjs`: `GET /health`, `POST /api/v3/send-sms` (enforcing `^[A-Za-z0-9]{1,20}$` `csms_id`), `POST /emails`, `GET /_test/messages`, `POST /_test/reset`.
  * Pure Playwright E2E specs (zero `"server-only"` package imports) verifying async WebP gallery upgrade + zero broken images, COD/MFS/shipped/late-IPN SMS & email delivery + staff invite email, and `perf-budget.spec.ts` (self-seeding & cleaning up a `.webp` product image, warming `'use cache'` in a separate context, asserting Desktop/Mobile Home & PDP `CLS <= 0.01`, `.webp` PDP delivery, initial JS `transferSize <= 256_000` bytes (`250 KiB`), and warmed CI `LCP < 2500ms`).

**Phase 4 Checkpoint:** Run `pnpm typecheck && pnpm lint && pnpm build && pnpm test && pnpm test:e2e && docker build -f apps/web/Dockerfile -t haatghor-web:ci . && docker build -f apps/worker/Dockerfile -t haatghor-worker:ci . && docker run --rm haatghor-worker:ci node -e "import('sharp').then(m => m.default({ create: { width: 10, height: 10, channels: 3, background: '#000' } }).webp().toBuffer())" && docker run --rm -v "$PWD/infra/caddy/Caddyfile:/etc/caddy/Caddyfile:ro" caddy:2-alpine caddy validate --config /etc/caddy/Caddyfile && /egm-drift-report docs/designs/`.

## Verification Plan

* **Typecheck & Lint:** `pnpm typecheck` and `pnpm lint` pass with zero errors or warnings across all packages (`@haatghor/notifications` included, `@haatghor/db` boundary enforced).
* **Migrations & Real-Postgres RLS:** `pnpm --filter @haatghor/db db:migrate` exits `0` with `0010` and `0011` recorded in `drizzle.__drizzle_migrations`; `pnpm test` passes all unit, RLS (`haatghor_app` `NOBYPASSRLS`, `REVOKE DELETE` preserved, `prune_old_outbox_events`, `forceDeadLetter`), cache, and MinIO/worker integration tests.
* **E2E & Performance Budget:** `pnpm test:e2e` passes all Gate 1–6 Playwright Desktop & Mobile suites plus `tests/e2e/perf-budget.spec.ts` against production `next start` with zero console errors.
* **Container & Caddy Validation:** `docker build` succeeds for `apps/web/Dockerfile` and `apps/worker/Dockerfile`, the `sharp` container import/WebP smoke check exits `0`, and `caddy validate --config infra/caddy/Caddyfile` passes in CI.
* **Spec-to-Code Drift Check:** `/egm-drift-report docs/designs/` reports zero unresolved drift.
