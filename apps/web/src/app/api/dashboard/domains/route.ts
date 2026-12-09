import type { NextRequest } from "next/server";
import {
  createPendingDomain,
  listTenantDomains,
  resolveExpectedCnameTarget,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { domainCreateSchema } from "@haatghor/shared";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

export async function GET() {
  try {
    const session = await requireMerchantSession(["owner", "manager"]);
    const domains = await withTenant(session.tenantId, (tx) =>
      listTenantDomains(tx, session.tenantId),
    );
    return noStoreJson({
      domains,
      expectedCnameTarget: resolveExpectedCnameTarget(),
    });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireMerchantSession(["owner"], {
      isMutation: true,
    });
    const input = domainCreateSchema.parse(await parseJsonBody(request));
    const domain = await withTenant(session.tenantId, (tx) =>
      createPendingDomain(tx, session.tenantId, input.hostname),
    );
    return noStoreJson(
      {
        domain,
        expectedCnameTarget: resolveExpectedCnameTarget(),
      },
      201,
    );
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
