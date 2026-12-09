import type { NextRequest } from "next/server";
import { z } from "zod";
import { verifyTenantDomain } from "@haatghor/db/service";
import { handleDashboardError, noStoreJson } from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";
import { invalidateHostCache } from "@/lib/valkey";

const uuidSchema = z.string().uuid();

export async function POST(
  _request: NextRequest,
  context: { params: Promise<{ domainId: string }> },
) {
  try {
    const session = await requireMerchantSession(["owner"], {
      isMutation: true,
    });
    const { domainId } = await context.params;
    const validDomainId = uuidSchema.parse(domainId);

    const domain = await verifyTenantDomain(session.tenantId, validDomainId);
    await invalidateHostCache(domain.hostname);

    return noStoreJson({ domain });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
