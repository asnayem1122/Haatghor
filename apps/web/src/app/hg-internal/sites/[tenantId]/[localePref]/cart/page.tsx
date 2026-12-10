import type { Metadata } from "next";
import { Suspense } from "react";
import { STOREFRONT_COPY } from "@haatghor/shared";
import { STOREFRONT_THEME_TOKENS } from "@haatghor/ui";
import {
  requireActiveStorefrontContext,
  resolveCachedStorefrontShell,
} from "@/lib/storefront-context";
import { CartView } from "../_components/cart-view";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tenantId: string; localePref: string }>;
}): Promise<Metadata> {
  const { tenantId, localePref } = await params;
  const ctx = await resolveCachedStorefrontShell(tenantId, localePref);
  const copy = STOREFRONT_COPY[ctx.effectiveLocale];
  return {
    title: { absolute: `${copy.nav.cart} | ${ctx.profile.displayName}` },
  };
}

async function CartPageContent({
  params,
}: {
  params: Promise<{ tenantId: string; localePref: string }>;
}) {
  const { tenantId, localePref } = await params;
  const ctx = await requireActiveStorefrontContext(tenantId, localePref);
  const tokens = STOREFRONT_THEME_TOKENS[ctx.themePreset];

  return (
    <CartView
      tenantId={ctx.tenantId}
      locale={ctx.effectiveLocale}
      headingClass={tokens.headingClass}
    />
  );
}

export default function StorefrontCartPage({
  params,
}: {
  params: Promise<{ tenantId: string; localePref: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="h-64 animate-pulse rounded-lg bg-black/5" />
      }
    >
      <CartPageContent params={params} />
    </Suspense>
  );
}
