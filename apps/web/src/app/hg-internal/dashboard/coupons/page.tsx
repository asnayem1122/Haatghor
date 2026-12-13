import type { Metadata } from "next";
import { Suspense } from "react";
import { listCoupons } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { DashboardShell } from "../_components/dashboard-shell";
import { loadDashboardSessionOrRedirect } from "../_lib/dashboard-loader";
import { CouponsManager } from "./_components/coupons-manager";

export const metadata: Metadata = {
  title: "Coupons",
};

async function CouponsPageContent() {
  const loaded = await loadDashboardSessionOrRedirect();
  if (loaded.kind === "select_org") {
    return null;
  }
  const { session, organizations } = loaded;
  const coupons = await withTenant(session.tenantId, (tx) =>
    listCoupons(tx, session.tenantId),
  );
  const canEdit =
    session.tenantStatus === "active" &&
    (session.role === "owner" || session.role === "manager");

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
        <h1 className="text-2xl font-semibold">Coupons</h1>
      </header>
      <CouponsManager initialCoupons={coupons} canEdit={canEdit} />
    </DashboardShell>
  );
}

export default function CouponsPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FAF7F2] p-8 text-sm text-[#16211D]/70">
          Loading coupons...
        </div>
      }
    >
      <CouponsPageContent />
    </Suspense>
  );
}
