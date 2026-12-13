<div align="center">
  <a href="https://github.com/asnayem1122/Haatghor">
    <img src="docs/assets/logo.svg" alt="Haatghor — Multi-Tenant Commerce Engine for Bangladesh" width="640" />
  </a>

  <p>
    <strong>Multi-tenant D2C commerce platform built for Bangladesh — bilingual EN/বাংলা storefronts, bKash/Nagad/SSLCommerz BYOG payments, Steadfast courier dispatch, and PostgreSQL 18 Row-Level Security.</strong>
  </p>

  <p>
    <img src="https://img.shields.io/badge/release-v1.0.0-0F5D45?style=flat-square" alt="Release v1.0.0" />
    <img src="https://img.shields.io/badge/license-PolyForm_Noncommercial_1.0.0-D9442B?style=flat-square" alt="PolyForm Noncommercial License 1.0.0" />
    <img src="https://img.shields.io/badge/Next.js-16.5-111827?style=flat-square&logo=next.js" alt="Next.js 16.5" />
    <img src="https://img.shields.io/badge/React-19-0F5D45?style=flat-square&logo=react" alt="React 19" />
    <img src="https://img.shields.io/badge/PostgreSQL-18_RLS-336791?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL 18 RLS" />
    <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript 5.9" />
    <img src="https://img.shields.io/badge/Node.js-26-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js 26" />
    <img src="https://img.shields.io/badge/pnpm-12-F69220?style=flat-square&logo=pnpm&logoColor=white" alt="pnpm 12" />
  </p>

  <p>
    <a href="#screenshots">Screenshots</a> ·
    <a href="#key-capabilities">Features</a> ·
    <a href="#tech-stack">Tech Stack</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="#production-deployment">Production</a>
  </p>
</div>

---

## Screenshots

<table>
  <tr>
    <td width="50%" align="center">
      <strong>Flagship Platform Landing (<code>/</code>)</strong><br /><br />
      <img src="docs/assets/marketing-desktop.png" alt="Haatghor Marketing Landing Page" />
    </td>
    <td width="50%" align="center">
      <strong>Bilingual Storefront (<code>kalam.&lt;domain&gt;</code>)</strong><br /><br />
      <img src="docs/assets/storefront-desktop.png" alt="Kalam Craft Storefront Home" />
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <strong>Product Detail, Swatches &amp; Volume Bundles</strong><br /><br />
      <img src="docs/assets/storefront-pdp-desktop.png" alt="Handloom Cotton Panjabi Product Detail Page" />
    </td>
    <td width="50%" align="center">
      <strong>Merchant Control Plane (<code>app.&lt;domain&gt;</code>)</strong><br /><br />
      <img src="docs/assets/dashboard-desktop.png" alt="Merchant Control Plane Overview" />
    </td>
  </tr>
</table>

---

## Key Capabilities

- **True Multi-Tenant Host & Subdomain Isolation:** Single Next.js 16 `proxy.ts` router serves the marketing site (`<ROOT_DOMAIN>`), merchant control plane (`app.<ROOT_DOMAIN>`), internal/webhook API (`api.<ROOT_DOMAIN>`), tenant subdomains (`<slug>.<ROOT_DOMAIN>`), and verified merchant custom domains with Caddy on-demand TLS (`/api/internal/tls/ask`).
- **Defense-in-Depth PostgreSQL 18 Dual-Role RLS:** Runtime traffic connects strictly through `haatghor_app` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`) with transaction-scoped `set_config('app.current_tenant_id', ..., true)` via `withTenant()`, completely separated from `haatghor_migrator` schema migrations.
- **Bilingual Storefronts (`EN` + `বাংলা`) & Sub-Second PPR:** Next.js 16 Cache Components (`'use cache'` tagged strictly by `tenantId`) paired with uncached `<Suspense>` live inventory islands, Banglish/Bengali search, responsive `aspect-[4/5]` cards, and zero layout shift.
- **Bangladesh Commerce Rails at 0% Platform Markup:**
  - **Cash on Delivery (COD)** with atomic stock decrement (`SELECT ... FOR UPDATE` / conditional guards) and HMAC-signed `no-store` guest order receipts.
  - **Manual MFS (`bKash`, `Nagad`, `Rocket`)** with sender phone + TrxID verification and overdue reconciliation alerts.
  - **BYOG SSLCommerz** where merchants store encrypted credentials in an AES-256-GCM vault (`PAYMENT_ENCRYPTION_KEY`), complete with IPN validation and automated reservation expiry reaping.
  - **Integer-Paisa Arithmetic:** All monetary values, delivery zone rules (`inside_dhaka`, `sub_dhaka`, `outside_dhaka`), volume bundles, and waterfall coupons are stored and computed in integer paisa (`BIGINT`/`INTEGER`).
- **Merchant Guild RBAC & Fulfillment Pipeline:** Better Auth + organization memberships (`owner`, `manager`, `packer`), explicit order state machine, 1-click **Steadfast Courier** dispatch + webhook tracking sync, and print-ready thermal/A4 BD invoices (`@media print`).
- **Resilient Dual-Lane Outbox Worker (`apps/worker`):**
  - PostgreSQL `outbox_events` claimed safely via `SECURITY DEFINER` `FOR UPDATE SKIP LOCKED` RPCs and dispatched across bulkhead BullMQ queues (`haatghor-outbox` and `haatghor-media`).
  - Automatic **`sharp` WebP media transcoding** (`maxWidth: 1200`, `quality: 80`, EXIF stripped, CAS status update, cache revalidation before raw deletion).
  - Async **SSLWireless SMS** (`csms_id` idempotency, GSM-7 sanitization `<= 160` chars) & **Resend Email** notifications with permanent-failure DLQ classification.
  - Automated reservation expiry reaper, outbox retention pruning (`>= 7` / `>= 30` day DB floors), and Prometheus `/metrics`.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Framework & UI** | Next.js `16.5.0` (App Router, Turbopack, Cache Components), React `19`, Tailwind CSS v4, custom SVG iconography |
| **Language & Validation** | TypeScript `5.9` (`strict` + `exactOptionalPropertyTypes`), Zod `3.25` |
| **Database & ORM** | PostgreSQL `18` (Row-Level Security, `SECURITY DEFINER` RPCs, FTS + trigram search), Drizzle ORM `0.45` & `drizzle-kit` |
| **Auth & Security** | Better Auth `1.7` (Organizations & RBAC), AES-256-GCM secret vaults, HMAC receipt & webhook verification |
| **Cache, Queues & Worker** | Valkey `9.2` (isolated LRU host cache & `noeviction` AOF queue), BullMQ `5.65`, esbuild, `sharp` `0.35` |
| **Object Storage** | S3-compatible / MinIO (`@aws-sdk/client-s3`, presigned uploads, magic-byte validation, immutable WebP delivery) |
| **External Integrations** | SSLCommerz (BYOG gateway), Steadfast Courier, SSLWireless SMS, Resend Email |
| **Testing & Tooling** | Vitest `4`, Playwright `1.65`, ESLint `9` (flat config, `--max-warnings=0`), pnpm `12` workspaces |
| **Infra & Edge** | Multi-stage non-root `node:26-bookworm-slim` Docker images, Caddy v2 (on-demand TLS), GitHub Actions CI |

---

## Architecture

### Monorepo Workspaces

```text
Haatghor/
├── apps/
│   ├── web/                  # @haatghor/web — Next.js 16.5 SSR/PPR storefronts, dashboard & API routes
│   └── worker/               # @haatghor/worker — BullMQ outbox worker, sharp WebP pipeline, reaper & /metrics
├── packages/
│   ├── shared/               # @haatghor/shared — Zod schemas, paisa math, routing helpers, EN/বাংলা copy
│   ├── db/                   # @haatghor/db — Drizzle schemas, PG 18 migrations, RLS helpers & domain services
│   ├── ui/                   # @haatghor/ui — Theme presets, CSS variables & Haatghor SVG brand mark
│   ├── storage/              # @haatghor/storage — S3/MinIO presigning, object ops & magic-byte checks
│   ├── payments/             # @haatghor/payments — SSLCommerz adapter & AES-256-GCM payment vault
│   ├── courier/              # @haatghor/courier — Steadfast adapter & AES-256-GCM courier vault
│   └── notifications/        # @haatghor/notifications — SSLWireless SMS & Resend Email adapters
├── infra/
│   ├── caddy/Caddyfile       # Production reverse proxy + on-demand custom domain TLS
│   └── postgres/init.sql     # PostgreSQL role/database bootstrap
├── tests/                    # Unit, real-PG 18 RLS/concurrency, integration, cache & Playwright E2E suites
└── docs/                     # Architecture decisions (DECISIONS.md), gate specs, sitemap & runbook
```

### Multi-Tenant Host Surfaces

| Host Pattern | Surface | Responsibility |
| :--- | :--- | :--- |
| `<ROOT_DOMAIN>` / `www.<ROOT_DOMAIN>` | Marketing | SaaS platform overview and onboarding entry |
| `app.<ROOT_DOMAIN>` | Merchant Control Plane | Better Auth sign-in/up, catalog, orders, fulfillment, staff & settings |
| `<slug>.<ROOT_DOMAIN>` / verified custom domain | Tenant Storefront | Isolated bilingual storefront, catalog, cart, checkout & signed receipts |
| `api.<ROOT_DOMAIN>` | Internal & Webhooks | Health checks, cache revalidation, Caddy TLS ask, payment & courier webhooks |

---

## Quick Start

### Prerequisites

- **Node.js 26+** & **pnpm 12** (`corepack enable`)
- **Docker** (for local PostgreSQL 18, Valkey 9.2, and MinIO)

### 1. Start Backing Infrastructure

```bash
docker compose up -d
```

This boots `postgres` (`:5432`), `valkey` (`:6379`), and `minio` (`:9000` API / `:9001` Console) and provisions the `haatghor-media` bucket.

### 2. Install & Configure Environment

```bash
pnpm install
cp .env.example .env.local
```

Review `.env.local` if you changed local database passwords or secrets.

### 3. Bootstrap Roles, Run Migrations & Seed Demo Stores

```bash
pnpm db:bootstrap
pnpm --filter @haatghor/db db:migrate
pnpm --filter @haatghor/storage storage:init-bucket
pnpm db:seed:demo
```

### 4. Run Locally

```bash
pnpm dev
```

In a second terminal, optionally run the background worker (`apps/worker`):

```bash
pnpm --filter @haatghor/worker dev
```

Open in your browser (`*.localhost` resolves to loopback automatically in modern Chromium browsers):

- **Marketing Site:** `http://localhost:3000/`
- **Merchant Control Plane:** `http://app.localhost:3000/signin`
- **Seeded Storefronts:** `http://kalam.localhost:3000/` and `http://rodela.localhost:3000/`

**Demo Merchant Accounts (seeded by `db:seed:demo`):**

| Store | Email | Password |
| :--- | :--- | :--- |
| Kalam Craft (`kalam`) | `owner@kalam.demo` | `HaatghorDemo#2026` |
| Rodela Botanicals (`rodela`) | `owner@rodela.demo` | `HaatghorDemo#2026` |

---

## Verification & Quality Gates

All gates are verified in CI (`.github/workflows/ci.yml`) against live PostgreSQL 18, Valkey 9.2, MinIO, Playwright Chromium, Docker multi-stage builds, and Caddy config validation:

```bash
pnpm typecheck    # Full workspace + tests TypeScript check
pnpm lint         # ESLint across all workspaces (--max-warnings=0 in CI)
pnpm build        # Builds @haatghor/worker (esbuild) and @haatghor/web (Next.js standalone/PPR)
pnpm test         # Vitest unit, real-PG 18 RLS isolation, cache, storage & worker integration suites
pnpm test:e2e     # Playwright mobile + desktop E2E and Core Web Vitals performance budgets
```

---

## Production Deployment

Haatghor ships with production-hardened, non-root `node:26-bookworm-slim` Dockerfiles (`apps/web/Dockerfile`, `apps/worker/Dockerfile`), `infra/caddy/Caddyfile` with on-demand TLS verification, split `valkey-cache` (`allkeys-lru`) and `valkey-queue` (`noeviction` + AOF) services in `docker-compose.prod.yml`, and full operational procedures:

- **[Engineering Charter](AGENTS.md)** — Non-negotiable security, RLS, caching, and DoD standards
- **[Architectural Decisions](docs/DECISIONS.md)** — Locked engineering ADRs (`DEC-ARCH-*`)
- **[Design Specifications Sitemap](docs/SITEMAP.md)** — Gate 1–6 specifications under `docs/designs/`
- **[Production Operations Runbook](docs/RUNBOOK.md)** — Rollout order, DB backups, Valkey queue recovery, Caddy TLS & Prometheus `/metrics`

---

## License

Copyright 2026 [@asnayem1122](https://github.com/asnayem1122).

Haatghor is licensed under the **[PolyForm Noncommercial License 1.0.0](LICENSE)** (`PolyForm-Noncommercial-1.0.0`).

- **Permitted:** Personal study, hobby projects, research, experimentation, and use by qualified noncommercial organizations.
- **Not Permitted:** Any commercial use — including commercial storefront hosting, multi-tenant SaaS operation, paid client deployments, or internal business use — without a separate written commercial license from the copyright holder.

