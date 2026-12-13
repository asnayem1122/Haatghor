import type { Metadata } from "next";
import { Suspense } from "react";
import { listCategories, listProducts } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { DashboardShell } from "../_components/dashboard-shell";
import { loadDashboardSessionOrRedirect } from "../_lib/dashboard-loader";
import { ProductsManager } from "./_components/products-manager";

export const metadata: Metadata = {
  title: "Products",
  description: "Manage bilingual catalog items, variants, media, and volume bundles.",
};

async function ProductsPageContent() {
  const loaded = await loadDashboardSessionOrRedirect();
  if (loaded.kind === "select_org") {
    return null;
  }
  const { session, organizations } = loaded;
  const { products, categories } = await withTenant(
    session.tenantId,
    async (tx) => {
      const prods = await listProducts(tx, session.tenantId, { limit: 100 });
      const cats = await listCategories(tx, session.tenantId);
      return { products: prods, categories: cats };
    },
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
        <h1 className="text-2xl font-semibold">Products</h1>
        <p className="text-sm text-[#16211D]/70">
          Manage bilingual catalog items, variants, media, and volume offers.
        </p>
      </header>
      <ProductsManager
        initialProducts={products}
        categories={categories}
        canEdit={canEdit}
      />
    </DashboardShell>
  );
}

export default function ProductsPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FAF7F2] p-8 text-sm text-[#16211D]/70">
          Loading products...
        </div>
      }
    >
      <ProductsPageContent />
    </Suspense>
  );
}
