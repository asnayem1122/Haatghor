import type { NextRequest } from "next/server";
import {
  getTenantProfileByTenantId,
  updateTenantProfile,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { updateStoreProfileSchema } from "@haatghor/shared";
import { createS3StorageAdapterFromEnv } from "@haatghor/storage";
import { invalidateTenantCache } from "@/lib/cache-invalidation";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

export async function GET() {
  try {
    const session = await requireMerchantSession(["owner", "manager", "packer"]);
    const profile = await withTenant(session.tenantId, (tx) =>
      getTenantProfileByTenantId(tx, session.tenantId),
    );
    return noStoreJson({ profile, tenantStatus: session.tenantStatus });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const session = await requireMerchantSession(["owner", "manager"], {
      isMutation: true,
    });
    const rawBody = await parseJsonBody(request);
    if (
      typeof rawBody === "object" &&
      rawBody !== null &&
      "slug" in rawBody
    ) {
      return noStoreJson(
        { error: "Store slug is immutable after provisioning." },
        403,
      );
    }

    const input = updateStoreProfileSchema.parse(rawBody);
    const result = await withTenant(session.tenantId, (tx) =>
      updateTenantProfile(tx, session.tenantId, input),
    );
    if (!result) {
      return noStoreJson({ error: "Store profile not found." }, 404);
    }

    if (result.previousLogoKey) {
      const storage = createS3StorageAdapterFromEnv();
      await storage
        .deleteObject(result.previousLogoKey)
        .catch((err: unknown) => {
          console.warn(
            JSON.stringify({
              level: "warn",
              component: "store_profile",
              event: "previous_logo_cleanup_failed",
              key: result.previousLogoKey,
              message: err instanceof Error ? err.message : String(err),
            }),
          );
        });
    }

    invalidateTenantCache(session.tenantId, ["profile"]);
    return noStoreJson({ profile: result.profile });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
