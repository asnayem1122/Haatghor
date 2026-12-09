import { headers } from "next/headers";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { getBetterAuthBaseUrl } from "@haatghor/shared";
import { getAuth } from "@/lib/auth";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

const inviteStaffSchema = z.object({
  email: z.string().trim().email(),
  role: z.enum(["manager", "packer"]),
});

export async function GET() {
  try {
    const session = await requireMerchantSession(["owner"]);
    const reqHeaders = await headers();
    const orgData = await getAuth().api.getFullOrganization({
      headers: reqHeaders,
      query: { organizationId: session.organizationId },
    });

    return noStoreJson({
      members: orgData?.members ?? [],
      invitations: orgData?.invitations ?? [],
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
    const input = inviteStaffSchema.parse(await parseJsonBody(request));
    const reqHeaders = await headers();

    const invitation = await getAuth().api.createInvitation({
      headers: reqHeaders,
      body: {
        email: input.email,
        role: input.role,
        organizationId: session.organizationId,
      },
    });

    const inviteUrl = `${getBetterAuthBaseUrl(process.env)}/invite/${invitation.id}`;
    return noStoreJson(
      {
        invitationId: invitation.id,
        inviteUrl,
        email: invitation.email,
        role: invitation.role,
      },
      201,
    );
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
