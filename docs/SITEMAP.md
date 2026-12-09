# Haatghor Documentation Sitemap

## Core Governance & Architecture
- [Engineering Charter](../AGENTS.md)
- [Architectural Decisions](./DECISIONS.md)

## Design Specifications (`docs/designs/`)
- **Gate 1:** [01-multi-tenant-rls.md](./designs/01-multi-tenant-rls.md) — Multi-Tenant Routing (`proxy.ts`), PostgreSQL 18 Dual-Role RLS (`tenants`, `domains`, `tenant_profiles`), & Next.js 16.5 `'use cache'` Isolation *(2026-12-07, @asnayem1122)*
- **Gate 2:** [02-merchant-guild.md](./designs/02-merchant-guild.md) — Merchant Control Plane (`app.<ROOT_DOMAIN>`), Better Auth + Org RBAC, Catalog, Search & S3/MinIO Media Pipeline *(2026-12-07, @asnayem1122)*
- **Gate 3:** [03-haatghor-aura.md](./designs/03-haatghor-aura.md) — Bilingual Storefront (`EN`/`বাংলা`), Swatch PDP, Tenant-Isolated Cart & Concurrency-Safe Guest COD Checkout *(2026-12-08, @asnayem1122)*
- **Gate 4:** [04-payments-fulfillment-couriers.md](./designs/04-payments-fulfillment-couriers.md) — Manual MFS (`bKash`/`Nagad`/`Rocket`), Merchant Fulfillment Dashboard, `@media print` BD Invoice, AES-256-GCM Vault & Steadfast Courier Dispatch *(2026-12-08, @asnayem1122)*
- **Gate 5:** [05-byog-worker-domains.md](./designs/05-byog-worker-domains.md) — Transactional Outbox + BullMQ Worker (`apps/worker`), BYOG SSLCommerz Payments, Reservation Reaper & Self-Serve Custom Domains *(2026-12-08, @asnayem1122)*
- **Gate 6:** [06-media-notifications-prod-hardening.md](./designs/06-media-notifications-prod-hardening.md) — Media WebP Transcoding, Async Notifications (`@haatghor/notifications`), Outbox Retention, Telemetry & Production Docker/Caddy Hardening *(2026-12-09, @asnayem1122)*
