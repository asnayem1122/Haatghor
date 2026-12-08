import "server-only";
import { headers } from "next/headers";
import {
  getMerchantOrgMembership,
  getSoleOrganizationIdForUser,
  listUserOrganizations,
} from "@haatghor/db/auth";
import { getTenantStatusById } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { getAuth, type MerchantRole } from "./auth";

export type MerchantAuthErrorCode =
  | "UNAUTHENTICATED"
  | "NO_ORGANIZATION"
  | "ORGANIZATION_SELECTION_REQUIRED"
  | "FORBIDDEN"
  | "TENANT_SUSPENDED";

export class MerchantAuthError extends Error {
  readonly code: MerchantAuthErrorCode;
  readonly status: number;

  constructor(code: MerchantAuthErrorCode, status: number, message: string) {
    super(message);
    this.name = "MerchantAuthError";
    this.code = code;
    this.status = status;
  }
}

export interface MerchantSession {
  userId: string;
  email: string;
  name: string;
  organizationId: string;
  orgName: string;
  orgSlug: string;
  tenantId: string;
  role: MerchantRole;
  tenantStatus: "active" | "suspended";
}

function isMerchantRole(role: string): role is MerchantRole {
  return role === "owner" || role === "manager" || role === "packer";
}

/**
 * Strictly read-only merchant session and RBAC guard for Server Components,
 * Server Actions, and `/api/dashboard/*` handlers. Never mutates cookies.
 */
export async function requireMerchantSession(
  allowedRoles: readonly MerchantRole[],
  options?: { isMutation?: boolean },
): Promise<MerchantSession> {
  const requestHeaders = await headers();
  const sessionResult = await getAuth().api.getSession({
    headers: requestHeaders,
  });

  if (!sessionResult) {
    throw new MerchantAuthError(
      "UNAUTHENTICATED",
      401,
      "Authentication required on app surface.",
    );
  }

  let activeOrgId = sessionResult.session.activeOrganizationId ?? null;
  if (!activeOrgId) {
    const soleOrgId = await getSoleOrganizationIdForUser(sessionResult.user.id);
    if (soleOrgId) {
      activeOrgId = soleOrgId;
    } else {
      const orgs = await listUserOrganizations(sessionResult.user.id);
      if (orgs.length === 0) {
        throw new MerchantAuthError(
          "NO_ORGANIZATION",
          403,
          "No store provisioned for this account.",
        );
      }
      throw new MerchantAuthError(
        "ORGANIZATION_SELECTION_REQUIRED",
        409,
        "Select an active store workspace.",
      );
    }
  }

  const membership = await getMerchantOrgMembership(
    sessionResult.user.id,
    activeOrgId,
  );
  if (!membership || !isMerchantRole(membership.role)) {
    throw new MerchantAuthError(
      "FORBIDDEN",
      403,
      "User does not hold a valid merchant role in this store.",
    );
  }

  if (!allowedRoles.includes(membership.role)) {
    throw new MerchantAuthError(
      "FORBIDDEN",
      403,
      `Role "${membership.role}" is not permitted for this operation.`,
    );
  }

  const tenantStatus = await withTenant(membership.tenantId, (tx) =>
    getTenantStatusById(tx, membership.tenantId),
  );
  if (!tenantStatus) {
    throw new MerchantAuthError(
      "FORBIDDEN",
      403,
      "Tenant record is unavailable.",
    );
  }

  if (options?.isMutation && tenantStatus === "suspended") {
    throw new MerchantAuthError(
      "TENANT_SUSPENDED",
      403,
      "Store is suspended; mutations are disabled.",
    );
  }

  return {
    userId: sessionResult.user.id,
    email: sessionResult.user.email,
    name: sessionResult.user.name,
    organizationId: membership.organizationId,
    orgName: membership.orgName,
    orgSlug: membership.orgSlug,
    tenantId: membership.tenantId,
    role: membership.role,
    tenantStatus,
  };
}

/**
 * Resolves the authenticated Better Auth user without requiring an active store
 * (used by `/onboarding`, `/api/dashboard/store/provision`, and `/invite/[id]`).
 */
export async function requireAuthenticatedUser(): Promise<{
  userId: string;
  email: string;
  name: string;
}> {
  const requestHeaders = await headers();
  const sessionResult = await getAuth().api.getSession({
    headers: requestHeaders,
  });

  if (!sessionResult) {
    throw new MerchantAuthError(
      "UNAUTHENTICATED",
      401,
      "Authentication required.",
    );
  }

  return {
    userId: sessionResult.user.id,
    email: sessionResult.user.email,
    name: sessionResult.user.name,
  };
}
