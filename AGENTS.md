# Haatghor Engineering Charter (AGENTS.md)

## Core Engineering Values
1. **Correctness over speed:** Never ship a workaround that violates a data, security, or concurrency invariant.
2. **Defense in depth:** Multi-tenant isolation is enforced at BOTH the application layer (`withTenant()`) and the PostgreSQL layer (RLS on a `NOBYPASSRLS` role). Neither layer trusts the other alone.
3. **Explicit over implicit:** Validate all external inputs at boundaries with Zod. Store money exclusively as integer paisa (`BIGINT`/`INTEGER`), never floats. Use explicit state machines for order and shipment transitions.
4. **Clean boundaries:** External services (storage, couriers, payment gateways, SMS) sit strictly behind typed adapter interfaces. Business logic never branches on `NODE_ENV` to fake success.
5. **Honest, respectful UX:** Win conversions through sub-second performance, clear pricing, upfront delivery costs, and minimal friction—never dark patterns or fabricated social proof.
6. **Evidence-first verification:** Every claim of completion must be backed by raw command output (typecheck, lint, unit, integration, RLS, or E2E). Unverified items must be marked `UNVERIFIED`.

## Hard Prohibitions (Automatic Goldfish REJECT)
- Using `any`, `@ts-ignore`, `@ts-nocheck`, or disabling lint rules to pass checks.
- Writing `.skip`, `.only`, weakened assertions, or mocked DB queries for RLS/concurrency tests.
- Connecting runtime app code with a DB superuser, table owner, or `BYPASSRLS` role.
- Empty `catch` blocks or silently swallowing errors.
- Session-level `SET` on pooled Postgres connections (must use transaction-scoped `set_config(..., true)`).
- Hardcoding secrets, tenant IDs, or bypassing signature/auth verification.
- Leaving dead code, commented-out blocks, or stray `console.log` statements in committed files.
- Using `unstable_cache` (must use Next.js `use cache` with explicit `tenantId: string` and `tenant:<id>:*` tags; never cache auth, PII, or live stock).
- Importing DB tables across module boundaries directly (must go through each module's `service.ts`).
- Using un-scoped Valkey keys (all keys must be scoped with tenant/domain prefix).

## Gate Definition of Done (DoD)
A gate is NOT complete until all five pass cleanly on a fresh run:
1. `pnpm typecheck` — zero TypeScript errors across all workspaces.
2. `pnpm lint` — zero lint errors or warnings introduced.
3. `pnpm test` — unit, real-Postgres RLS isolation, and concurrency tests pass.
4. `pnpm test:e2e` (Gates 3+) — Playwright mobile + desktop flows pass with zero console errors.
5. `/egm-drift-report docs/designs/` — zero unresolved spec-to-code drift.
