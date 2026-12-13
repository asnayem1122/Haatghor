import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import {
  getProductById,
  listMediaByProduct,
  listVariantsByProduct,
  listVolumeBundlesByProduct,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { createS3StorageAdapterFromEnv } from "@haatghor/storage";
import { DashboardShell } from "../../_components/dashboard-shell";
import { loadDashboardSessionOrRedirect } from "../../_lib/dashboard-loader";
import { ProductDetailEditor } from "./_components/product-detail-editor";

export const metadata: Metadata = {
  title: "Edit Product",
};

async function ProductDetailContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const loaded = await loadDashboardSessionOrRedirect();
  if (loaded.kind === "select_org") {
    return null;
  }
  const { session, organizations } = loaded;
  const { id } = await params;

  const data = await withTenant(session.tenantId, async (tx) => {
    const product = await getProductById(tx, session.tenantId, id);
    if (!product) {
      return null;
    }
    const variants = await listVariantsByProduct(tx, session.tenantId, id);
    const media = await listMediaByProduct(tx, session.tenantId, id);
    const bundles = await listVolumeBundlesByProduct(tx, session.tenantId, id);
    return { product, variants, media, bundles };
  });

  if (!data) {
    notFound();
  }

  const storage = createS3StorageAdapterFromEnv();
  const mediaWithUrls = data.media.map((m) => ({
    id: m.id,
    storageKey: m.storageKey,
    publicUrl: storage.getPublicUrl(m.storageKey),
    altText: m.altText,
  }));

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
        <h1 className="text-2xl font-semibold">{data.product.titleEn}</h1>
        <p className="text-sm text-[#16211D]/70">
          Slug: <code>{data.product.slug}</code>
        </p>
      </header>
      <ProductDetailEditor
        product={data.product}
        variants={data.variants}
        media={mediaWithUrls}
        bundles={data.bundles}
        canEdit={canEdit}
      />
    </DashboardShell>
  );
}

export default function ProductDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FAF7F2] p-8 text-sm text-[#16211D]/70">
          Loading product editor...
        </div>
      }
    >
      <ProductDetailContent params={params} />
    </Suspense>
  );
}
