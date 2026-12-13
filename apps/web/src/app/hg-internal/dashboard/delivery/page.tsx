import type { Metadata } from "next";
import { Suspense } from "react";
import { listDeliveryRules } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import type { DeliveryZone } from "@haatghor/shared";
import { DashboardShell } from "../_components/dashboard-shell";
import { loadDashboardSessionOrRedirect } from "../_lib/dashboard-loader";
import { DeliveryEditor } from "./_components/delivery-editor";

export const metadata: Metadata = {
  title: "Delivery Rules",
};

async function DeliveryPageContent() {
  const loaded = await loadDashboardSessionOrRedirect();
  if (loaded.kind === "select_org") {
    return null;
  }
  const { session, organizations } = loaded;
  const rules = await withTenant(session.tenantId, (tx) =>
    listDeliveryRules(tx, session.tenantId),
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
        <h1 className="text-2xl font-semibold">Delivery Rules</h1>
        <p className="text-sm text-[#16211D]/70">
          Configure flat delivery fees and free-shipping thresholds across
          Bangladesh zones.
        </p>
      </header>
      <DeliveryEditor
        initialRules={rules.map((r) => ({
          zone: r.zone as DeliveryZone,
          feePaisa: r.feePaisa,
          freeShippingThresholdPaisa: r.freeShippingThresholdPaisa,
        }))}
        canEdit={canEdit}
      />
    </DashboardShell>
  );
}

export default function DeliveryPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FAF7F2] p-8 text-sm text-[#16211D]/70">
          Loading delivery rules...
        </div>
      }
    >
      <DeliveryPageContent />
    </Suspense>
  );
}
