import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { pickLocalizedText } from "@haatghor/shared";
import { STOREFRONT_THEME_TOKENS } from "@haatghor/ui";
import { getStorefrontProductBySlugCached } from "@/lib/storefront-cache";
import {
  requireActiveStorefrontContext,
  resolveCachedStorefrontShell,
} from "@/lib/storefront-context";
import { ProductBuyBox } from "../../_components/product-buy-box";
import { ProductStockIsland } from "../../_components/product-stock-island";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tenantId: string; localePref: string; slug: string }>;
}): Promise<Metadata> {
  const { tenantId, localePref, slug } = await params;
  const ctx = await resolveCachedStorefrontShell(tenantId, localePref);
  const detail = await getStorefrontProductBySlugCached(ctx.tenantId, slug);
  if (!detail) {
    return { title: { absolute: ctx.profile.displayName } };
  }
  const title = pickLocalizedText(
    ctx.effectiveLocale,
    detail.product.titleEn,
    detail.product.titleBn,
  );
  return {
    title: { absolute: `${title} | ${ctx.profile.displayName}` },
  };
}

async function ProductDetailContent({
  params,
}: {
  params: Promise<{ tenantId: string; localePref: string; slug: string }>;
}) {
  const { tenantId, localePref, slug } = await params;
  const ctx = await requireActiveStorefrontContext(tenantId, localePref);
  const detail = await getStorefrontProductBySlugCached(ctx.tenantId, slug);

  if (!detail) {
    notFound();
  }

  const tokens = STOREFRONT_THEME_TOKENS[ctx.themePreset];

  return (
    <>
      <Suspense fallback={null}>
        <ProductStockIsland
          tenantId={ctx.tenantId}
          productId={detail.product.id}
          defaultVariantId={detail.variants[0]?.id ?? null}
          locale={ctx.effectiveLocale}
        />
      </Suspense>
      <ProductBuyBox
        tenantId={ctx.tenantId}
        detail={detail}
        locale={ctx.effectiveLocale}
        headingClass={tokens.headingClass}
      />
    </>
  );
}

export default function StorefrontProductPage({
  params,
}: {
  params: Promise<{ tenantId: string; localePref: string; slug: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="grid gap-8 lg:grid-cols-2">
          <div className="mx-auto aspect-[4/5] w-full max-w-[260px] animate-pulse rounded-lg bg-black/5 sm:max-w-[360px] lg:max-w-none" />
          <div className="space-y-4">
            <div className="h-8 w-2/3 animate-pulse rounded bg-black/5" />
            <div className="h-7 w-32 animate-pulse rounded-full bg-black/5" />
            <div className="h-12 w-full animate-pulse rounded bg-black/5" />
          </div>
        </div>
      }
    >
      <ProductDetailContent params={params} />
    </Suspense>
  );
}
