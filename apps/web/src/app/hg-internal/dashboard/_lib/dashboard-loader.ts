import "server-only";
import { redirect } from "next/navigation";
import {
  listUserOrganizations,
  type MerchantOrgMembership,
} from "@haatghor/db/auth";
import type { MerchantRole } from "@/lib/auth";
import {
  MerchantAuthError,
  requireMerchantSession,
  type MerchantSession,
} from "@/lib/merchant-session";

export type DashboardSessionLoadResult =
  | {
      kind: "ready";
      session: MerchantSession;
      organizations: MerchantOrgMembership[];
    }
  | {
      kind: "select_org";
      organizations: MerchantOrgMembership[];
    };

export async function loadDashboardSessionOrRedirect(
  allowedRoles: readonly MerchantRole[] = ["owner", "manager", "packer"],
): Promise<DashboardSessionLoadResult> {
  try {
    const session = await requireMerchantSession(allowedRoles);
    const organizations = await listUserOrganizations(session.userId);
    return { kind: "ready", session, organizations };
  } catch (error: unknown) {
    if (error instanceof MerchantAuthError) {
      if (error.code === "UNAUTHENTICATED") {
        redirect("/signin");
      }
      if (error.code === "NO_ORGANIZATION") {
        redirect("/onboarding");
      }
      if (error.code === "ORGANIZATION_SELECTION_REQUIRED") {
        // Re-check session user to list their organizations for switcher
        const { requireAuthenticatedUser } = await import(
          "@/lib/merchant-session"
        );
        const user = await requireAuthenticatedUser();
        const organizations = await listUserOrganizations(user.userId);
        return { kind: "select_org", organizations };
      }
      redirect("/");
    }
    throw error;
  }
}
