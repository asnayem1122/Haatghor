import { Suspense, type CSSProperties, type ReactNode } from "react";
import {
  getStorefrontThemeCssVars,
  STOREFRONT_THEME_TOKENS,
} from "@haatghor/ui";
import { resolveCachedStorefrontShell } from "@/lib/storefront-context";
import {
  StorefrontFooter,
  StorefrontHeader,
} from "./_components/storefront-chrome";
import { StorefrontHeaderGuard } from "./_components/storefront-header-guard";

function StorefrontShellFallback() {
  return (
    <div className="flex min-h-screen flex-col bg-white text-slate-900">
      <header className="h-16 border-b border-slate-200" />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <div className="h-56 animate-pulse rounded-lg bg-black/5" />
      </main>
    </div>
  );
}

async function StorefrontShell({
  params,
  children,
}: {
  params: Promise<{ tenantId: string; localePref: string }>;
  children: ReactNode;
}) {
  const { tenantId, localePref } = await params;
  const ctx = await resolveCachedStorefrontShell(tenantId, localePref);
  const cssVars = getStorefrontThemeCssVars(
    ctx.themePreset,
    ctx.profile.accentHex,
  );
  const tokens = STOREFRONT_THEME_TOKENS[ctx.themePreset];

  return (
    <div
      lang={ctx.effectiveLocale}
      data-tenant-id={ctx.tenantId}
      data-theme-preset={ctx.themePreset}
      style={{
        ...(cssVars as CSSProperties),
        backgroundColor: "var(--hg-surface)",
        color: "var(--hg-ink)",
        fontFamily: "var(--hg-font-sans)",
        lineHeight: tokens.bodyLineHeight,
      }}
      className="flex min-h-screen flex-col"
    >
      <Suspense fallback={null}>
        <StorefrontHeaderGuard
          tenantId={ctx.tenantId}
          localePref={ctx.localePref}
        />
      </Suspense>

      <StorefrontHeader
        tenantId={ctx.tenantId}
        displayName={ctx.profile.displayName}
        logoUrl={ctx.profile.logoUrl}
        locale={ctx.effectiveLocale}
      />

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {children}
      </main>

      <StorefrontFooter
        displayName={ctx.profile.displayName}
        tagline={ctx.profile.tagline}
        locale={ctx.effectiveLocale}
      />
    </div>
  );
}

export default function StorefrontLayout({
  params,
  children,
}: {
  params: Promise<{ tenantId: string; localePref: string }>;
  children: ReactNode;
}) {
  return (
    <Suspense fallback={<StorefrontShellFallback />}>
      <StorefrontShell params={params}>{children}</StorefrontShell>
    </Suspense>
  );
}
