import { headers } from "next/headers";
import type { NextRequest } from "next/server";
import { getAuth } from "@/lib/auth";
import { handleDashboardError, noStoreJson } from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ memberId: string }> },
) {
  try {
    const session = await requireMerchantSession(["owner"], {
      isMutation: true,
    });
    const { memberId } = await context.params;
    const reqHeaders = await headers();

    await getAuth().api.removeMember({
      headers: reqHeaders,
      body: {
        memberIdOrEmail: memberId,
        organizationId: session.organizationId,
      },
    });

    return noStoreJson({ deleted: true });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
