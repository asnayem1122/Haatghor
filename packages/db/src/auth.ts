import "server-only";
import { and, eq } from "drizzle-orm";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { getDefaultDbClient, type DbClient } from "./client";
import {
  account,
  invitation,
  member,
  organization,
  session,
  user,
  verification,
} from "./schema/auth";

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
