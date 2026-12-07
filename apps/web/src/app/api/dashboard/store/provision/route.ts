import { headers } from "next/headers";
import type { NextRequest } from "next/server";
import {
  createInitialTenantProfile,
  deprovisionUnlinkedTenant,
  provisionTenantStore,
  seedDefaultDeliveryRules,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { provisionStoreSchema } from "@haatghor/shared";
import { getAuth, runWithServerOrgProvisioning } from "@/lib/auth";
import { invalidateTenantCache } from "@/lib/cache-invalidation";
import {
  extractPgErrorCode,
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireAuthenticatedUser } from "@/lib/merchant-session";
import { invalidateHostCache } from "@/lib/valkey";

export async function POST(request: NextRequest) {
  let provisionedTenantId: string | null = null;

  try {
    await requireAuthenticatedUser();
    const rawBody = await parseJsonBody(request);
    const input = provisionStoreSchema.parse(rawBody);

    provisionedTenantId = await provisionTenantStore(input.slug);
    const tenantId = provisionedTenantId;
    const reqHeaders = await headers();
    const auth = getAuth();

    let createdOrgId: string | null = null;
    try {
      const createdOrg = await runWithServerOrgProvisioning(tenantId, () =>
        auth.api.createOrganization({
          headers: reqHeaders,
          body: {
            name: input.displayName,
            slug: input.slug,
          },
        }),
      );

      if (!createdOrg.id) {
        throw new Error("Organization creation returned no ID.");
      }
      createdOrgId = createdOrg.id;

      await auth.api.setActiveOrganization({
        headers: reqHeaders,
        body: { organizationId: createdOrg.id },
      });

      await withTenant(tenantId, async (tx) => {
        await createInitialTenantProfile(tx, tenantId, {
          displayName: input.displayName,
          tagline: input.tagline,
          themePreset: input.themePreset,
          accentHex: input.accentHex,
          defaultLocale: input.defaultLocale,
        });
        await seedDefaultDeliveryRules(tx, tenantId);
      });
    } catch (innerError: unknown) {
      if (!createdOrgId) {
        await deprovisionUnlinkedTenant(tenantId).catch((compErr: unknown) => {
          console.error(
            JSON.stringify({
              level: "error",
              component: "store_provision",
              event: "deprovision_compensation_failed",
              tenantId,
              message:
                compErr instanceof Error ? compErr.message : String(compErr),
            }),
          );
        });
      }
      throw innerError;
    }

    const rootDomain = process.env.ROOT_DOMAIN?.trim() || "localhost:3000";
    await invalidateHostCache(`${input.slug}.${rootDomain}`);
    invalidateTenantCache(tenantId, ["profile", "delivery"]);

    return noStoreJson(
      {
        tenantId,
        organizationId: createdOrgId,
        slug: input.slug,
      },
      201,
    );
  } catch (error: unknown) {
    const pgCode = extractPgErrorCode(error);
    if (pgCode === "23505") {
      return noStoreJson(
        { error: "This store slug is already taken." },
        409,
      );
    }
    return handleDashboardError(error);
  }
}
