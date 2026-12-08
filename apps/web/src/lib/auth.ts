import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { APIError, betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { organization } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements } from "better-auth/plugins/organization/access";
import {
  createBetterAuthDrizzleAdapter,
  getSoleOrganizationIdForUser,
} from "@haatghor/db/auth";

export const MERCHANT_ROLES = ["owner", "manager", "packer"] as const;
export type MerchantRole = (typeof MERCHANT_ROLES)[number];

const ac = createAccessControl({
  ...defaultStatements,
});

const ownerRole = ac.newRole({
  organization: ["update"],
  member: ["create", "update", "delete"],
  invitation: ["create", "cancel"],
});

const managerRole = ac.newRole({
  organization: [],
  member: [],
  invitation: [],
});

const packerRole = ac.newRole({
  organization: [],
  member: [],
  invitation: [],
});

const serverOrgProvisioningStorage = new AsyncLocalStorage<{
  tenantId: string;
}>();

export function runWithServerOrgProvisioning<T>(
  tenantId: string,
  fn: () => Promise<T>,
): Promise<T> {
  return serverOrgProvisioningStorage.run({ tenantId }, fn);
}

function getBetterAuthBaseUrl(): string {
  const configured = process.env.BETTER_AUTH_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  const rootDomain = process.env.ROOT_DOMAIN?.trim() || "localhost:3000";
  return `http://app.${rootDomain}`;
}

function getBetterAuthSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error(
      "BETTER_AUTH_SECRET (at least 32 characters) is required for Better Auth.",
    );
  }
  return secret;
}

function createAuthInstance() {
  const baseURL = getBetterAuthBaseUrl();
  const useSecureCookies = baseURL.startsWith("https://");

  return betterAuth({
    appName: "Haatghor",
    baseURL,
    trustedOrigins: [baseURL],
    secret: getBetterAuthSecret(),
    database: createBetterAuthDrizzleAdapter(),
    emailAndPassword: {
      enabled: true,
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": {
          window: 60,
          max: 30,
        },
        "/sign-up/email": {
          window: 60,
          max: 30,
        },
      },
    },
    advanced: {
      useSecureCookies,
      crossSubDomainCookies: {
        enabled: false,
      },
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        secure: useSecureCookies,
      },
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session) => {
            if (session.activeOrganizationId) {
              return { data: session };
            }
            const soleOrgId = await getSoleOrganizationIdForUser(
              session.userId,
            );
            if (!soleOrgId) {
              return { data: session };
            }
            return {
              data: {
                ...session,
                activeOrganizationId: soleOrgId,
              },
            };
          },
        },
      },
    },
    plugins: [
      organization({
        ac,
        roles: {
          owner: ownerRole,
          manager: managerRole,
          packer: packerRole,
        },
        allowUserToCreateOrganization: () =>
          serverOrgProvisioningStorage.getStore() !== undefined,
        schema: {
          organization: {
            additionalFields: {
              tenantId: {
                type: "string",
                required: true,
                input: false,
              },
            },
          },
        },
        sendInvitationEmail: async (data) => {
          await Promise.resolve();
          const inviteUrl = `${baseURL}/invite/${data.id}`;
          console.warn(
            JSON.stringify({
              level: "info",
              component: "better-auth",
              event: "staff_invitation_created",
              invitationId: data.id,
              organizationId: data.organization.id,
              role: data.role,
              inviteUrl,
            }),
          );
        },
        organizationHooks: {
          beforeCreateOrganization: async ({ organization: org }) => {
            await Promise.resolve();
            const ctx = serverOrgProvisioningStorage.getStore();
            if (!ctx) {
              throw new APIError("FORBIDDEN", {
                message: "Direct organization creation is disabled.",
              });
            }
            return { data: { ...org, tenantId: ctx.tenantId } };
          },
          beforeUpdateOrganization: async ({ organization: updates }) => {
            await Promise.resolve();
            const record = updates as Record<string, unknown>;
            if (
              record.slug !== undefined ||
              record.tenantId !== undefined ||
              record.tenant_id !== undefined
            ) {
              throw new APIError("FORBIDDEN", {
                message: "Store slug and tenantId are immutable.",
              });
            }
            return { data: updates };
          },
          beforeDeleteOrganization: async () => {
            await Promise.resolve();
            throw new APIError("FORBIDDEN", {
              message: "Organization deletion is disabled.",
            });
          },
        },
      }),
      nextCookies(),
    ],
  });
}

type AuthInstance = ReturnType<typeof createAuthInstance>;

const globalForAuth = globalThis as typeof globalThis & {
  __haatghorBetterAuth?: AuthInstance;
};

export function getAuth(): AuthInstance {
  if (!globalForAuth.__haatghorBetterAuth) {
    globalForAuth.__haatghorBetterAuth = createAuthInstance();
  }
  return globalForAuth.__haatghorBetterAuth;
}
