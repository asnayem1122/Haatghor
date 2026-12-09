import "server-only";
import { randomBytes } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  AppError,
  domainCreateSchema,
  isRegisterableCustomDomain,
} from "@haatghor/shared";
import type { DbClient, DbTx } from "../client";
import { domains, type Domain } from "../schema/index";
import { withTenant } from "../tenant";
import { enqueueOutboxEvent } from "./outbox";

const uuidSchema = z.string().uuid();

export const MAX_UNVERIFIED_DOMAINS_PER_TENANT = 5;
const DEFAULT_DNS_TIMEOUT_MS = 3000;

export interface DnsResolver {
  resolveTxt(hostname: string): Promise<string[][]>;
  resolveCname(hostname: string): Promise<string[]>;
}

export function parseDnsServersEnv(raw?: string): string[] {
  const source = (raw ?? process.env.CUSTOM_DOMAIN_DNS_SERVERS ?? "").trim();
  if (!source) {
    return [];
  }
  return source
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

export function resolveExpectedCnameTarget(
  rootDomain: string = process.env.ROOT_DOMAIN ?? "localhost:3000",
  explicitTarget?: string,
): string {
  const configured = (
    explicitTarget ??
    process.env.CUSTOM_DOMAIN_CNAME_TARGET ??
    ""
  )
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "");
  if (configured) {
    return configured;
  }

  const trimmedRoot = rootDomain.trim().toLowerCase();
  const colonIdx = trimmedRoot.indexOf(":");
  const rootHostname =
    colonIdx === -1 ? trimmedRoot : trimmedRoot.slice(0, colonIdx);
  return `shops.${rootHostname}`;
}

function isDnsNotFoundError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return (
    code === "ENODATA" ||
    code === "ENOTFOUND" ||
    code === "NODATA" ||
    code === "NXDOMAIN"
  );
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`DNS lookup timed out after ${String(timeoutMs)}ms (${label})`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export function createDefaultDnsResolver(
  options: {
    servers?: string[];
    timeoutMs?: number;
  } = {},
): DnsResolver {
  const timeoutMs = options.timeoutMs ?? DEFAULT_DNS_TIMEOUT_MS;
  const servers = options.servers ?? parseDnsServersEnv();
  const resolver = new Resolver({ timeout: timeoutMs, tries: 1 });
  if (servers.length > 0) {
    resolver.setServers(servers);
  }

  return {
    async resolveTxt(hostname: string): Promise<string[][]> {
      try {
        return await withTimeout(
          resolver.resolveTxt(hostname),
          timeoutMs,
          `TXT ${hostname}`,
        );
      } catch (error: unknown) {
        if (isDnsNotFoundError(error)) {
          return [];
        }
        throw error;
      }
    },
    async resolveCname(hostname: string): Promise<string[]> {
      try {
        return await withTimeout(
          resolver.resolveCname(hostname),
          timeoutMs,
          `CNAME ${hostname}`,
        );
      } catch (error: unknown) {
        if (isDnsNotFoundError(error)) {
          return [];
        }
        throw error;
      }
    },
  };
}

function extractPgConstraintInfo(error: unknown): {
  code?: string;
  constraint?: string;
} {
  if (typeof error !== "object" || error === null) {
    return {};
  }
  const record = error as {
    code?: unknown;
    constraint?: unknown;
    cause?: unknown;
  };
  if (typeof record.code === "string") {
    return {
      code: record.code,
      ...(typeof record.constraint === "string"
        ? { constraint: record.constraint }
        : {}),
    };
  }
  if (record.cause !== undefined) {
    return extractPgConstraintInfo(record.cause);
  }
  return {};
}

export async function listTenantDomains(
  tx: DbTx,
  tenantId: string,
): Promise<Domain[]> {
  const validTenantId = uuidSchema.parse(tenantId);
  return tx
    .select()
    .from(domains)
    .where(eq(domains.tenantId, validTenantId))
    .orderBy(asc(domains.createdAt), asc(domains.id));
}

export async function createPendingDomain(
  tx: DbTx,
  tenantId: string,
  rawHostname: string,
  options: { rootDomain?: string } = {},
): Promise<Domain> {
  const validTenantId = uuidSchema.parse(tenantId);
  const parsed = domainCreateSchema.parse({ hostname: rawHostname });
  const rootDomain =
    options.rootDomain ?? process.env.ROOT_DOMAIN ?? "localhost:3000";

  if (!isRegisterableCustomDomain(parsed.hostname, rootDomain)) {
    throw new AppError(
      "INVALID_CUSTOM_DOMAIN",
      "Enter a valid external custom domain (platform subdomains, local TLDs, IP literals, and ports are not allowed).",
      422,
    );
  }

  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext(${validTenantId}::text), hashtext('domain_create_cap'))`,
  );

  const countResult = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(domains)
    .where(and(eq(domains.tenantId, validTenantId), isNull(domains.verifiedAt)));

  const unverifiedCount = countResult[0]?.count ?? 0;
  if (unverifiedCount >= MAX_UNVERIFIED_DOMAINS_PER_TENANT) {
    throw new AppError(
      "DOMAIN_LIMIT_EXCEEDED",
      "Maximum of 5 unverified custom domains allowed per store.",
      429,
    );
  }

  const verificationToken = randomBytes(16).toString("hex");

  try {
    const [created] = await tx
      .insert(domains)
      .values({
        tenantId: validTenantId,
        hostname: parsed.hostname,
        verificationToken,
      })
      .returning();

    if (!created) {
      throw new Error("Failed to insert custom domain.");
    }
    return created;
  } catch (error: unknown) {
    const pgInfo = extractPgConstraintInfo(error);
    if (
      pgInfo.code === "23505" &&
      pgInfo.constraint === "domains_tenant_hostname_unique"
    ) {
      throw new AppError(
        "CONFLICT",
        "This domain is already registered in your store.",
        409,
      );
    }
    throw error;
  }
}

export async function getDomainForVerification(
  tx: DbTx,
  tenantId: string,
  domainId: string,
): Promise<Domain | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validDomainId = uuidSchema.parse(domainId);
  const [row] = await tx
    .select()
    .from(domains)
    .where(and(eq(domains.tenantId, validTenantId), eq(domains.id, validDomainId)))
    .limit(1);

  return row ?? null;
}

export async function markDomainVerified(
  tx: DbTx,
  tenantId: string,
  domainId: string,
  now: Date = new Date(),
): Promise<Domain> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validDomainId = uuidSchema.parse(domainId);

  try {
    const [updated] = await tx
      .update(domains)
      .set({
        verifiedAt: now,
        lastCheckedAt: now,
        lastError: null,
        updatedAt: now,
      })
      .where(
        and(eq(domains.tenantId, validTenantId), eq(domains.id, validDomainId)),
      )
      .returning();

    if (!updated) {
      throw new AppError("NOT_FOUND", "Custom domain not found.", 404);
    }

    await enqueueOutboxEvent(tx, validTenantId, {
      eventType: "domain.host_cache.invalidate",
      dedupeKey: `domain:${updated.hostname}`,
      payload: {
        hostname: updated.hostname,
        reason: "verified",
      },
    });

    return updated;
  } catch (error: unknown) {
    const pgInfo = extractPgConstraintInfo(error);
    if (
      pgInfo.code === "23505" &&
      pgInfo.constraint === "domains_verified_hostname_unique"
    ) {
      throw new AppError(
        "DOMAIN_ALREADY_VERIFIED",
        "This custom domain is already verified by another store.",
        409,
      );
    }
    throw error;
  }
}

export async function recordDomainCheckError(
  tx: DbTx,
  tenantId: string,
  domainId: string,
  errorMessage: string,
  now: Date = new Date(),
): Promise<Domain | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validDomainId = uuidSchema.parse(domainId);

  const [updated] = await tx
    .update(domains)
    .set({
      lastCheckedAt: now,
      lastError: errorMessage.slice(0, 500),
      updatedAt: now,
    })
    .where(
      and(eq(domains.tenantId, validTenantId), eq(domains.id, validDomainId)),
    )
    .returning();

  return updated ?? null;
}

/**
 * Split-phase custom domain DNS verification:
 * `TX 1` reads domain -> DNS TXT + CNAME lookup outside DB transaction ->
 * `TX 2` marks verified + enqueues `domain.host_cache.invalidate` (or persists
 * `last_checked_at` + `last_error` before throwing `422 DNS_VERIFICATION_FAILED`).
 */
export async function verifyTenantDomain(
  tenantId: string,
  domainId: string,
  options: {
    db?: DbClient;
    dnsResolver?: DnsResolver;
    rootDomain?: string;
    cnameTarget?: string;
    now?: Date;
  } = {},
): Promise<Domain> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validDomainId = uuidSchema.parse(domainId);
  const dbOpt = options.db ? { db: options.db } : undefined;

  const domain = await withTenant(
    validTenantId,
    (tx) => getDomainForVerification(tx, validTenantId, validDomainId),
    dbOpt,
  );

  if (!domain) {
    throw new AppError("NOT_FOUND", "Custom domain not found.", 404);
  }

  const now = options.now ?? new Date();
  if (domain.verifiedAt !== null) {
    return domain;
  }

  if (!domain.verificationToken) {
    await withTenant(
      validTenantId,
      (tx) =>
        recordDomainCheckError(
          tx,
          validTenantId,
          validDomainId,
          "Domain is missing a verification token.",
          now,
        ),
      dbOpt,
    );
    throw new AppError(
      "DNS_VERIFICATION_FAILED",
      "Domain is missing a verification token.",
      422,
    );
  }

  const resolver = options.dnsResolver ?? createDefaultDnsResolver();
  const expectedTxtHost = `_haatghor-verify.${domain.hostname}`;
  const expectedTxtValue = `haatghor-verify=${domain.verificationToken}`;
  const expectedCnameTarget = resolveExpectedCnameTarget(
    options.rootDomain,
    options.cnameTarget,
  );

  let txtValid = false;
  let cnameValid = false;
  let diagnosticError = "";

  try {
    const [txtRecords, cnameRecords] = await Promise.all([
      resolver.resolveTxt(expectedTxtHost),
      resolver.resolveCname(domain.hostname),
    ]);

    txtValid = txtRecords.some(
      (chunks) => chunks.join("").trim() === expectedTxtValue,
    );
    cnameValid = cnameRecords.some(
      (target) =>
        target.trim().toLowerCase().replace(/\.+$/, "") === expectedCnameTarget,
    );

    if (!txtValid && !cnameValid) {
      diagnosticError = `Missing TXT (${expectedTxtHost} = ${expectedTxtValue}) and CNAME (${domain.hostname} -> ${expectedCnameTarget}).`;
    } else if (!txtValid) {
      diagnosticError = `TXT record "${expectedTxtValue}" not found at ${expectedTxtHost}.`;
    } else if (!cnameValid) {
      diagnosticError = `CNAME record for ${domain.hostname} must point to ${expectedCnameTarget}.`;
    }
  } catch (error: unknown) {
    diagnosticError =
      error instanceof Error
        ? `DNS lookup failed: ${error.message}`
        : "DNS lookup failed.";
  }

  if (!txtValid || !cnameValid) {
    await withTenant(
      validTenantId,
      (tx) =>
        recordDomainCheckError(
          tx,
          validTenantId,
          validDomainId,
          diagnosticError,
          now,
        ),
      dbOpt,
    );
    throw new AppError("DNS_VERIFICATION_FAILED", diagnosticError, 422);
  }

  return withTenant(
    validTenantId,
    (tx) => markDomainVerified(tx, validTenantId, validDomainId, now),
    dbOpt,
  );
}

export async function deleteTenantDomain(
  tx: DbTx,
  tenantId: string,
  domainId: string,
): Promise<{
  deleted: Domain;
  invalidatedHostname: string | null;
}> {
  const validTenantId = uuidSchema.parse(tenantId);
  const validDomainId = uuidSchema.parse(domainId);

  const [deleted] = await tx
    .delete(domains)
    .where(and(eq(domains.tenantId, validTenantId), eq(domains.id, validDomainId)))
    .returning();

  if (!deleted) {
    throw new AppError("NOT_FOUND", "Custom domain not found.", 404);
  }

  if (deleted.verifiedAt !== null) {
    await enqueueOutboxEvent(tx, validTenantId, {
      eventType: "domain.host_cache.invalidate",
      dedupeKey: `domain:${deleted.hostname}`,
      payload: {
        hostname: deleted.hostname,
        reason: "deleted",
      },
    });
  }

  return {
    deleted,
    invalidatedHostname: deleted.verifiedAt !== null ? deleted.hostname : null,
  };
}
