# Haatghor Architectural Decisions

This document records locked architectural decisions for the Haatghor platform. Changes to any locked decision require an explicit ADR amendment.

## `DEC-ARCH-01`: Custom Multi-Tenant SaaS Build (2-Process Modular Monolith)
- **Decision:** Custom multi-tenant SaaS build using Next.js (`>= 16.5.0`) App Router, TypeScript, Drizzle ORM (`0.45.x`), PostgreSQL 18 (native `uuidv7()`), and Valkey 9.2.
- **Runtime Topology:** 2-process Modular Monolith (`apps/web` + `apps/worker`), with strict ESLint module-boundary imports and a Transactional Outbox for BullMQ jobs.
- **Constraint:** No Medusa, Saleor, or third-party headless commerce wrapper.

## `DEC-ARCH-02`: Shared PostgreSQL 18 Database with Mandatory RLS
- **Decision:** Shared PostgreSQL 18 database (using native `uuidv7()` primary keys) with mandatory `tenant_id` column and Row-Level Security (`ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`) on all tenant-scoped tables.
- **Role Separation:**
  - Runtime application connects exclusively as `haatghor_app` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`, `statement_timeout = '5000'`), never as table owner or superuser.
  - Schema migrations run exclusively under `haatghor_migrator`.

## `DEC-ARCH-03`: Zero Platform Fund Custody
- **Decision:** Haatghor holds zero platform fund custody to comply with Bangladesh Bank PSO/PSP regulations.
- **Supported Payment Modes:**
  1. Cash on Delivery (COD)
  2. Manual MFS (bKash/Nagad TxID verification)
  3. BYOG (Bring Your Own Gateway) with AES-256-GCM encrypted merchant credentials.

## `DEC-ARCH-04`: Subdomain Multi-Tenancy & Custom Domains
- **Decision:** Subdomain multi-tenancy (`<shop>.haatghor.com.bd` in production; `<shop>.localhost:3000` locally via `ROOT_DOMAIN`).
- **Custom Domains:** A `domains` table will be provisioned from Gate 1 to support custom merchant domains.

## `DEC-ARCH-05`: Origin-Isolated Auth Boundaries
- **Decision:** Merchant dashboard lives on `app.<ROOT_DOMAIN>` (Better Auth + Organization RBAC).
- **Cookie Isolation:** Storefront buyer cookies are strictly `HostOnly` (no wildcard `Domain` attribute).

## `DEC-ARCH-06`: Enforced Storefront Performance Budget & Honest UX
- **Decision:** Strict storefront performance budget: LCP < 1.5s on 4G, CLS = 0.00, INP < 100ms.
- **UX Policy:** Honest, respectful UX with zero dark patterns or fabricated social proof.

## `DEC-ARCH-07`: Cache Isolation & Composite Foreign Keys
- **Cache Isolation:** Every Next.js `use cache` scope must take `tenantId: string` explicitly, tag with `tenant:<id>:*`, never cache auth/PII/live stock, and pass a cold-start 2-tenant cache leak test in CI.
- **Relational Integrity:** Every tenant-to-tenant table relation must use composite foreign keys `(tenant_id, ref_id)`.
