import { Suspense } from "react";
import { STOREFRONT_THEME_TOKENS } from "@haatghor/ui";
import { getStorefrontPaymentConfigsCached } from "@/lib/storefront-cache";
import { requireActiveStorefrontContext } from "@/lib/storefront-context";
import { CheckoutForm } from "../_components/checkout-form";

async function CheckoutPageContent({
  params,
}: {
  params: Promise<{ tenantId: string; localePref: string }>;
}) {
  const { tenantId, localePref } = await params;
  const ctx = await requireActiveStorefrontContext(tenantId, localePref);
  const paymentOptions = await getStorefrontPaymentConfigsCached(ctx.tenantId);
  const tokens = STOREFRONT_THEME_TOKENS[ctx.themePreset];

  return (
    <CheckoutForm
      tenantId={ctx.tenantId}
      locale={ctx.effectiveLocale}
      headingClass={tokens.headingClass}
      paymentConfigs={paymentOptions.mfsConfigs}
      sslcommerzEnabled={paymentOptions.sslcommerzEnabled}
    />
  );
}

export default function StorefrontCheckoutPage({
  params,
}: {
  params: Promise<{ tenantId: string; localePref: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="h-96 animate-pulse rounded-lg bg-black/5" />
      }
    >
      <CheckoutPageContent params={params} />
    </Suspense>
  );
}
