import type { NextRequest } from "next/server";
import {
  getTenantCourierConfigMasked,
  upsertTenantCourierConfig,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { courierConfigUpsertSchema } from "@haatghor/shared";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

export async function GET() {
  try {
    const session = await requireMerchantSession(["owner", "manager"]);
    const config = await withTenant(session.tenantId, (tx) =>
      getTenantCourierConfigMasked(tx, session.tenantId, "steadfast"),
    );
    return noStoreJson({ config });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    const session = await requireMerchantSession(["owner"], {
      isMutation: true,
    });
    const input = courierConfigUpsertSchema.parse(await parseJsonBody(request));
    const encryptionKey = process.env.COURIER_ENCRYPTION_KEY?.trim();
    const config = await withTenant(session.tenantId, (tx) =>
      upsertTenantCourierConfig(
        tx,
        session.tenantId,
        input,
        encryptionKey ? { encryptionKey } : {},
      ),
    );
    return noStoreJson({ config });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
