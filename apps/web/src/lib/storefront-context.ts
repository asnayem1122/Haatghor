import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { z } from "zod";
import {
  localePreferenceSchema,
  type StoreLocale,
  type StoreLocalePreference,
  type ThemePreset,
  THEME_PRESETS,
} from "@haatghor/shared";
import {
  getTenantProfileCached,
  type CachedTenantProfile,
} from "./tenant-profile-cache";

const tenantIdSchema = z.string().uuid();

export interface ActiveStorefrontContext {
  tenantId: string;
  localePref: StoreLocalePreference;
  effectiveLocale: StoreLocale;
  themePreset: ThemePreset;
  profile: CachedTenantProfile;
}

function normalizeThemePreset(raw: string): ThemePreset {
  return (THEME_PRESETS as readonly string[]).includes(raw)
    ? (raw as ThemePreset)
    : "editorial-minimal";
}

export function resolveEffectiveStoreLocale(
  localePref: StoreLocalePreference,
  defaultLocale: string,
): StoreLocale {
  if (localePref === "en" || localePref === "bn") {
    return localePref;
  }
  return defaultLocale === "bn" ? "bn" : "en";
}

/**
 * Validates route params and resolves the `'use cache'`d tenant shell without
 * reading `headers()` so `layout.tsx` remains inside the static PPR shell.
 */
export async function resolveCachedStorefrontShell(
  tenantId: string,
  localePref: string,
): Promise<ActiveStorefrontContext> {
  const parsedTenantId = tenantIdSchema.safeParse(tenantId);
  const parsedLocalePref = localePreferenceSchema.safeParse(localePref);
  if (!parsedTenantId.success || !parsedLocalePref.success) {
    notFound();
  }

  const profile = await getTenantProfileCached(parsedTenantId.data);
  if (!profile) {
    notFound();
  }

  return {
    tenantId: parsedTenantId.data,
    localePref: parsedLocalePref.data,
    effectiveLocale: resolveEffectiveStoreLocale(
      parsedLocalePref.data,
      profile.defaultLocale,
    ),
    themePreset: normalizeThemePreset(profile.themePreset),
    profile,
  };
}

/**
 * Enforces proxy-injected `x-haatghor-surface === "storefront"` and
 * `x-haatghor-tenant-id === tenantId` inside `<Suspense>` boundaries.
 * Keyed on primitive strings via React `cache()` for parallel layout/page guards.
 */
export const requireActiveStorefrontContext = cache(
  async (
    tenantId: string,
    localePref: string,
  ): Promise<ActiveStorefrontContext> => {
    const shell = await resolveCachedStorefrontShell(tenantId, localePref);
    const requestHeaders = await headers();
    const surface = requestHeaders.get("x-haatghor-surface");
    const verifiedTenantId = requestHeaders.get("x-haatghor-tenant-id");

    if (
      surface !== "storefront" ||
      !verifiedTenantId ||
      verifiedTenantId !== shell.tenantId
    ) {
      notFound();
    }

    return shell;
  },
);
