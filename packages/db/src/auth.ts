import "server-only";
import { and, asc, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { getDefaultDbClient, type DbClient } from "./client";
import { withTenant } from "./tenant";
import {
  account,
  invitation,
  member,
  organization,
  session,
  tenantProfiles,
  user,
  verification,
} from "./schema/index";

const uuidSchema = z.string().uuid();

export const authSchema = {
  user,
  session,
  account,
  verification,
  organization,
  member,
  invitation,
};

export function createBetterAuthDrizzleAdapter(
  db: DbClient = getDefaultDbClient(),
) {
  return drizzleAdapter(db, {
    provider: "pg",
    schema: authSchema,
  });
}

export async function getSoleOrganizationIdForUser(
  userId: string,
  db: DbClient = getDefaultDbClient(),
): Promise<string | null> {
  const memberships = await db
    .select({ organizationId: member.organizationId })
    .from(member)
    .where(eq(member.userId, userId))
    .limit(2);

  if (memberships.length === 1 && memberships[0]) {
    return memberships[0].organizationId;
  }
  return null;
}

export interface MerchantOrgMembership {
  organizationId: string;
  tenantId: string;
  orgName: string;
  orgSlug: string;
  role: string;
}

export async function getMerchantOrgMembership(
  userId: string,
  organizationId: string,
  db: DbClient = getDefaultDbClient(),
): Promise<MerchantOrgMembership | null> {
  const rows = await db
    .select({
      organizationId: organization.id,
      tenantId: organization.tenantId,
      orgName: organization.name,
      orgSlug: organization.slug,
      role: member.role,
    })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(
      and(
        eq(member.userId, userId),
        eq(member.organizationId, organizationId),
      ),
    )
    .limit(1);

  return rows[0] ?? null;
}

export async function listUserOrganizations(
  userId: string,
  db: DbClient = getDefaultDbClient(),
): Promise<MerchantOrgMembership[]> {
  return db
    .select({
      organizationId: organization.id,
      tenantId: organization.tenantId,
      orgName: organization.name,
      orgSlug: organization.slug,
      role: member.role,
    })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(eq(member.userId, userId));
}

export async function getTenantIdByOrganizationId(
  organizationId: string,
  db: DbClient = getDefaultDbClient(),
): Promise<string | null> {
  const [row] = await db
    .select({ tenantId: organization.tenantId })
    .from(organization)
    .where(eq(organization.id, organizationId))
    .limit(1);

  return row?.tenantId ?? null;
}

export interface PendingInvitationNotificationContext {
  invitationId: string;
  organizationId: string;
  tenantId: string;
  storeDisplayName: string;
  email: string;
  role: string;
}

export async function getPendingInvitationForTenant(
  tenantId: string,
  invitationId: string,
  options: { db?: DbClient; now?: Date } = {},
): Promise<PendingInvitationNotificationContext | null> {
  const validTenantId = uuidSchema.parse(tenantId);
  const db = options.db ?? getDefaultDbClient();
  const now = options.now ?? new Date();

  const [row] = await withTenant(
    validTenantId,
    async (tx) =>
      tx
        .select({
          invitationId: invitation.id,
          organizationId: organization.id,
          tenantId: organization.tenantId,
          storeDisplayName: tenantProfiles.displayName,
          email: invitation.email,
          role: invitation.role,
        })
        .from(invitation)
        .innerJoin(organization, eq(organization.id, invitation.organizationId))
        .leftJoin(
          tenantProfiles,
          eq(tenantProfiles.tenantId, organization.tenantId),
        )
        .where(
          and(
            eq(organization.tenantId, validTenantId),
            eq(invitation.id, invitationId),
            eq(invitation.status, "pending"),
            gt(invitation.expiresAt, now),
          ),
        )
        .limit(1),
    { db },
  );

  if (!row) {
    return null;
  }

  return {
    invitationId: row.invitationId,
    organizationId: row.organizationId,
    tenantId: row.tenantId,
    storeDisplayName: row.storeDisplayName ?? "Haatghor",
    email: row.email,
    role: row.role ?? "member",
  };
}

export { getPendingInvitationForTenant as getPendingInvitationNotificationContext };

export interface TenantOwnerEmailContext {
  userId: string;
  email: string;
  name: string;
  storeDisplayName: string;
}

export async function getOwnerEmailForTenant(
  tenantId: string,
  db: DbClient = getDefaultDbClient(),
): Promise<TenantOwnerEmailContext | null> {
  const validTenantId = uuidSchema.parse(tenantId);

  const [row] = await withTenant(
    validTenantId,
    async (tx) =>
      tx
        .select({
          userId: user.id,
          email: user.email,
          name: user.name,
          storeDisplayName: tenantProfiles.displayName,
        })
        .from(member)
        .innerJoin(organization, eq(organization.id, member.organizationId))
        .innerJoin(user, eq(user.id, member.userId))
        .leftJoin(
          tenantProfiles,
          eq(tenantProfiles.tenantId, organization.tenantId),
        )
        .where(
          and(
            eq(organization.tenantId, validTenantId),
            eq(member.role, "owner"),
          ),
        )
        .orderBy(asc(member.createdAt), asc(member.id))
        .limit(1),
    { db },
  );

  if (!row) {
    return null;
  }

  return {
    userId: row.userId,
    email: row.email,
    name: row.name,
    storeDisplayName: row.storeDisplayName ?? "Haatghor",
  };
}
