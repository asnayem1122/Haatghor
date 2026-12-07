import Link from "next/link";
import { Suspense } from "react";
import { listCategories, listProducts } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { DashboardShell } from "./_components/dashboard-shell";
import { loadDashboardSessionOrRedirect } from "./_lib/dashboard-loader";

async function DashboardOverviewContent() {
  const loaded = await loadDashboardSessionOrRedirect();
  if (loaded.kind === "select_org") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#FAF7F2] px-4">
        <div className="w-full max-w-md rounded-2xl border border-[#E5E0D8] bg-white p-6">
          <h1 className="text-lg font-semibold text-[#16211D]">
            Select Store Workspace
          </h1>
          <div className="mt-4 space-y-2">
            {loaded.organizations.map((org) => (
              <form
                key={org.organizationId}
                action="/api/auth/organization/set-active"
                method="POST"
              >
                <input
                  type="hidden"
                  name="organizationId"
                  value={org.organizationId}
                />
                <div className="flex items-center justify-between rounded-lg border border-[#E5E0D8] p-3">
                  <div>
                    <p className="text-sm font-medium">{org.orgName}</p>
                    <p className="text-xs text-[#16211D]/60">
                      {org.orgSlug} · {org.role}
                    </p>
                  </div>
                  <Link
                    href="/products"
                    className="text-xs font-medium text-[#0F5D45] underline"
                  >
                    Open
                  </Link>
                </div>
              </form>
            ))}
          </div>
        </div>
      </main>
    );
  }

  const { session, organizations } = loaded;
  const stats = await withTenant(session.tenantId, async (tx) => {
    const [prods, cats] = await Promise.all([
      listProducts(tx, session.tenantId, { limit: 100 }),
      listCategories(tx, session.tenantId),
    ]);
    return {
      productCount: prods.length,
      categoryCount: cats.length,
    };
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
      <header className="mb-8">
        <h1 className="text-2xl font-semibold text-[#16211D]">
          {session.orgName}
        </h1>
        <p className="mt-1 text-sm text-[#16211D]/70">
          Storefront slug: <code>{session.orgSlug}</code> · Signed in as{" "}
          {session.email}
        </p>
      </header>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-[#E5E0D8] bg-white p-5">
          <p className="text-xs font-medium uppercase tracking-wider text-[#16211D]/60">
            Products
          </p>
          <p className="mt-2 text-3xl font-semibold text-[#0F5D45]">
            {stats.productCount}
          </p>
          <Link
            href="/products"
            className="mt-3 inline-block text-xs font-medium text-[#0F5D45] underline"
          >
            Manage catalog
          </Link>
        </div>

        <div className="rounded-xl border border-[#E5E0D8] bg-white p-5">
          <p className="text-xs font-medium uppercase tracking-wider text-[#16211D]/60">
            Categories
          </p>
          <p className="mt-2 text-3xl font-semibold text-[#0F5D45]">
            {stats.categoryCount}
          </p>
          <Link
            href="/categories"
            className="mt-3 inline-block text-xs font-medium text-[#0F5D45] underline"
          >
            Manage categories
          </Link>
        </div>

        <div className="rounded-xl border border-[#E5E0D8] bg-white p-5">
          <p className="text-xs font-medium uppercase tracking-wider text-[#16211D]/60">
            Store Settings
          </p>
          <p className="mt-2 text-sm text-[#16211D]/80">
            Theme preset, accent color, logo, and BD delivery zones.
          </p>
          <Link
            href="/settings"
            className="mt-3 inline-block text-xs font-medium text-[#0F5D45] underline"
          >
            Customize store
          </Link>
        </div>
      </div>
    </DashboardShell>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-[#FAF7F2] text-sm text-[#16211D]/70">
          Loading merchant dashboard...
        </main>
      }
    >
      <DashboardOverviewContent />
    </Suspense>
  );
}
