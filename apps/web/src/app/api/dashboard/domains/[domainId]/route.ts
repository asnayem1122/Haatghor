import type { NextRequest } from "next/server";
import { z } from "zod";
import { deleteTenantDomain } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { handleDashboardError, noStoreJson } from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";
import { invalidateHostCache } from "@/lib/valkey";

const uuidSchema = z.string().uuid();

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ domainId: string }> },
) {
  try {
    const session = await requireMerchantSession(["owner"], {
      isMutation: true,
    });
    const { domainId } = await context.params;
    const validDomainId = uuidSchema.parse(domainId);

    const result = await withTenant(session.tenantId, (tx) =>
      deleteTenantDomain(tx, session.tenantId, validDomainId),
    );

    if (result.invalidatedHostname) {
      await invalidateHostCache(result.invalidatedHostname);
    }

    return noStoreJson({ deleted: result.deleted });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
