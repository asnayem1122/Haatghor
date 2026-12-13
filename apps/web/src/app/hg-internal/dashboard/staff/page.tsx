import type { Metadata } from "next";
import { headers } from "next/headers";
import { Suspense } from "react";
import { getAuth } from "@/lib/auth";
import { DashboardShell } from "../_components/dashboard-shell";
import { loadDashboardSessionOrRedirect } from "../_lib/dashboard-loader";
import { StaffManager } from "./_components/staff-manager";

export const metadata: Metadata = {
  title: "Staff & Access Control",
};

async function StaffPageContent() {
  const loaded = await loadDashboardSessionOrRedirect(["owner"]);
  if (loaded.kind === "select_org") {
    return null;
  }
  const { session, organizations } = loaded;
  const orgData = await getAuth().api.getFullOrganization({
    headers: await headers(),
    query: { organizationId: session.organizationId },
  });

  return (
    <DashboardShell
      orgName={session.orgName}
      orgSlug={session.orgSlug}
      organizationId={session.organizationId}
      role={session.role}
      tenantStatus={session.tenantStatus}
      organizations={organizations}
    >
      <header className="mb-6">
        <h1 className="text-2xl font-semibold">Staff & Access Control</h1>
      </header>
      <StaffManager initialMembers={orgData?.members ?? []} />
    </DashboardShell>
  );
}

export default function StaffPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FAF7F2] p-8 text-sm text-[#16211D]/70">
          Loading staff...
        </div>
      }
    >
      <StaffPageContent />
    </Suspense>
  );
}
