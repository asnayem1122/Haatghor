import type { Metadata } from "next";
import { Suspense } from "react";
import {
  getTenantCourierConfigMasked,
  getTenantGatewayConfigMasked,
  getTenantProfileByTenantId,
  listTenantDomains,
  listTenantPaymentConfigsForDashboard,
  resolveExpectedCnameTarget,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import type { MfsAccountType, MfsProvider } from "@haatghor/shared";
import { createS3StorageAdapterFromEnv } from "@haatghor/storage";
import { DashboardShell } from "../_components/dashboard-shell";
import { loadDashboardSessionOrRedirect } from "../_lib/dashboard-loader";
import { CourierSettingsEditor } from "./_components/courier-settings-editor";
import { CustomDomainsEditor } from "./_components/custom-domains-editor";
import { GatewaySettingsEditor } from "./_components/gateway-settings-editor";
import { PaymentSettingsEditor } from "./_components/payment-settings-editor";
import { ThemeSettingsEditor } from "./_components/theme-settings-editor";

export const metadata: Metadata = {
  title: "Store Settings",
  description: "Configure storefront theme, MFS, SSLCommerz, Steadfast courier, and custom domains.",
};

async function SettingsPageContent() {
  const loaded = await loadDashboardSessionOrRedirect();
  if (loaded.kind === "select_org") {
    return null;
  }
  const { session, organizations } = loaded;
  const isOwner = session.role === "owner";
  const canViewPaymentAndCourier =
    session.role === "owner" || session.role === "manager";

  const data = await withTenant(session.tenantId, async (tx) => {
    const profile = await getTenantProfileByTenantId(tx, session.tenantId);
    if (!profile) {
      return null;
    }
    if (!canViewPaymentAndCourier) {
      return {
        profile,
        paymentConfigs: [],
        courierConfig: null,
        gatewayConfig: null,
        tenantDomains: [],
      };
    }
    const paymentConfigs = await listTenantPaymentConfigsForDashboard(
      tx,
      session.tenantId,
    );
    const courierConfig = await getTenantCourierConfigMasked(
      tx,
      session.tenantId,
      "steadfast",
    );
    const gatewayConfig = await getTenantGatewayConfigMasked(
      tx,
      session.tenantId,
      "sslcommerz",
    );
    const tenantDomains = await listTenantDomains(tx, session.tenantId);
    return {
      profile,
      paymentConfigs,
      courierConfig,
      gatewayConfig,
      tenantDomains,
    };
  });

  if (!data) {
    return null;
  }

  const storage = createS3StorageAdapterFromEnv();
  const logoUrl = data.profile.logoKey
    ? storage.getPublicUrl(data.profile.logoKey)
    : null;
  const canEditProfile =
    session.tenantStatus === "active" &&
    (session.role === "owner" || session.role === "manager");
  const isActiveTenant = session.tenantStatus === "active";

  const expectedCnameTarget = resolveExpectedCnameTarget();

  return (
    <DashboardShell
      orgName={session.orgName}
      orgSlug={session.orgSlug}
      organizationId={session.organizationId}
      role={session.role}
      tenantStatus={session.tenantStatus}
      organizations={organizations}
    >
      <header className="mb-4">
        <h1 className="text-2xl font-semibold tracking-tight">
          Theme &amp; Store Settings
        </h1>
        <p className="mt-1 text-sm text-[#16211D]/70">
          Manage storefront identity, Manual MFS numbers, SSLCommerz BYOG,
          Steadfast courier dispatch, and verified custom domains.
        </p>
      </header>

      {/* Sticky Anchor Jump-Nav keeping all 5 sections visible in DOM */}
      <nav
        aria-label="Settings sections"
        className="sticky top-0 z-20 mb-6 flex w-full gap-2 overflow-x-auto rounded-xl border border-[#E5E0D8] bg-white/95 p-2 backdrop-blur-sm [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-wrap sm:overflow-visible"
      >
        {[
          { href: "#theme", label: "Theme & Profile" },
          { href: "#mfs", label: "Manual MFS" },
          { href: "#sslcommerz", label: "SSLCommerz BYOG" },
          { href: "#courier", label: "Steadfast Courier" },
          { href: "#domains", label: "Custom Domains" },
        ].map((item) => (
          <a
            key={item.href}
            href={item.href}
            className="inline-flex min-h-[40px] shrink-0 items-center rounded-lg border border-[#E5E0D8] bg-[#FAF7F2] px-3.5 py-2 text-xs font-semibold text-[#16211D] transition hover:border-[#0F5D45] hover:text-[#0F5D45]"
          >
            {item.label}
          </a>
        ))}
      </nav>

      <div className="space-y-6">
        <section id="theme" className="scroll-mt-16">
          <ThemeSettingsEditor
            initialProfile={{
              displayName: data.profile.displayName,
              tagline: data.profile.tagline,
              themePreset: data.profile.themePreset,
              accentHex: data.profile.accentHex,
              defaultLocale: data.profile.defaultLocale,
              supportPhone: data.profile.supportPhone,
              storeAddress: data.profile.storeAddress,
            }}
            initialLogoUrl={logoUrl}
            canEdit={canEditProfile}
          />
        </section>

        {canViewPaymentAndCourier && data.courierConfig ? (
          <>
            <section id="mfs" className="scroll-mt-16">
              <PaymentSettingsEditor
                initialConfigs={data.paymentConfigs.map((c) => ({
                  provider: c.provider as MfsProvider,
                  accountNumber: c.accountNumber,
                  accountType: c.accountType as MfsAccountType,
                  instructionsEn: c.instructionsEn,
                  instructionsBn: c.instructionsBn,
                  isActive: c.isActive,
                }))}
                isOwner={isOwner}
                isActiveTenant={isActiveTenant}
              />
            </section>
            <section id="sslcommerz" className="scroll-mt-16">
              <GatewaySettingsEditor
                tenantId={session.tenantId}
                initialConfig={{
                  configured: data.gatewayConfig.configured,
                  provider: data.gatewayConfig.provider,
                  isSandbox: data.gatewayConfig.isSandbox,
                  isActive: data.gatewayConfig.isActive,
                  storeIdLast4: data.gatewayConfig.storeIdLast4,
                  storePasswdLast4: data.gatewayConfig.storePasswdLast4,
                }}
                isOwner={isOwner}
                isActiveTenant={isActiveTenant}
              />
            </section>
            <section id="courier" className="scroll-mt-16">
              <CourierSettingsEditor
                tenantId={session.tenantId}
                initialConfig={{
                  configured: data.courierConfig.configured,
                  provider: data.courierConfig.provider,
                  isActive: data.courierConfig.isActive,
                  apiKeyLast4: data.courierConfig.apiKeyLast4,
                  secretKeyLast4: data.courierConfig.secretKeyLast4,
                  webhookSecretLast4: data.courierConfig.webhookSecretLast4,
                }}
                isOwner={isOwner}
                isActiveTenant={isActiveTenant}
              />
            </section>
            <section id="domains" className="scroll-mt-16">
              <CustomDomainsEditor
                initialDomains={data.tenantDomains.map((d) => ({
                  id: d.id,
                  hostname: d.hostname,
                  verificationToken: d.verificationToken,
                  verifiedAt: d.verifiedAt?.toISOString() ?? null,
                  lastCheckedAt: d.lastCheckedAt?.toISOString() ?? null,
                  lastError: d.lastError,
                }))}
                expectedCnameTarget={expectedCnameTarget}
                isOwner={isOwner}
                isActiveTenant={isActiveTenant}
              />
            </section>
          </>
        ) : (
          <section
            data-testid="settings-packer-restricted"
            className="rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900"
          >
            Payment wallet and courier API configurations are restricted to
            store owners and managers.
          </section>
        )}
      </div>
    </DashboardShell>
  );
}

export default function SettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FAF7F2] p-8 text-sm text-[#16211D]/70">
          Loading store settings...
        </div>
      }
    >
      <SettingsPageContent />
    </Suspense>
  );
}
