import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import { getTenantProfileCached } from "@/lib/tenant-profile-cache";

const tenantIdSchema = z.string().uuid();

async function TenantStorefrontContent({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  const { tenantId } = await params;
  const parsedTenantId = tenantIdSchema.safeParse(tenantId);
  if (!parsedTenantId.success) {
    notFound();
  }

  const requestHeaders = await headers();
  const verifiedTenantId = requestHeaders.get("x-haatghor-tenant-id");
  if (!verifiedTenantId || verifiedTenantId !== parsedTenantId.data) {
    notFound();
  }

  const profile = await getTenantProfileCached(parsedTenantId.data);
  if (!profile) {
    notFound();
  }

  return (
    <main
      className="flex min-h-screen flex-col items-center justify-center px-6 py-16 text-center"
      data-tenant-id={profile.tenantId}
    >
      <div className="max-w-lg space-y-3">
        <h1 className="text-3xl font-semibold tracking-tight text-[#0F5D45]">
          {profile.displayName}
        </h1>
        {profile.tagline ? (
          <p className="text-base text-[#16211D]/80">{profile.tagline}</p>
        ) : null}
        <p className="text-xs text-[#16211D]/50">
          Tenant: {profile.tenantId}
        </p>
      </div>
    </main>
  );
}

export default function TenantSitePage({
  params,
}: {
  params: Promise<{ tenantId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center p-8 text-sm text-[#16211D]/70">
          Loading storefront...
        </main>
      }
    >
      <TenantStorefrontContent params={params} />
    </Suspense>
  );
}
