import { Suspense } from "react";
import { STOREFRONT_THEME_TOKENS } from "@haatghor/ui";
import { requireActiveStorefrontContext } from "@/lib/storefront-context";
import { CartView } from "../_components/cart-view";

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
