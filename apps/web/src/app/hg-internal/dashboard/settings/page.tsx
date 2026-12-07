import { Suspense } from "react";
import { getTenantProfileByTenantId } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { createS3StorageAdapterFromEnv } from "@haatghor/storage";
import { DashboardShell } from "../_components/dashboard-shell";
import { loadDashboardSessionOrRedirect } from "../_lib/dashboard-loader";
import { ThemeSettingsEditor } from "./_components/theme-settings-editor";

async function SettingsPageContent() {
  const loaded = await loadDashboardSessionOrRedirect();
  if (loaded.kind === "select_org") {
    return null;
  }
  const { session, organizations } = loaded;
  const profile = await withTenant(session.tenantId, (tx) =>
    getTenantProfileByTenantId(tx, session.tenantId),
  );
  if (!profile) {
    return null;
  }

  const storage = createS3StorageAdapterFromEnv();
  const logoUrl = profile.logoKey ? storage.getPublicUrl(profile.logoKey) : null;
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
        <h1 className="text-2xl font-semibold">Theme & Store Settings</h1>
      </header>
      <ThemeSettingsEditor
        initialProfile={profile}
        initialLogoUrl={logoUrl}
        canEdit={canEdit}
      />
    </DashboardShell>
  );
}

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <main className="p-8 text-sm text-[#16211D]/70">
          Loading store settings...
        </main>
      }
    >
      <SettingsPageContent />
    </Suspense>
  );
}
