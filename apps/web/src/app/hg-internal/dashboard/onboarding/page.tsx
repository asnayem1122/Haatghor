"use client";

import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";
import { THEME_PRESETS, type StoreLocale, type ThemePreset } from "@haatghor/shared";

export default function OnboardingPage() {
  const router = useRouter();
  const [slug, setSlug] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [tagline, setTagline] = useState("");
  const [themePreset, setThemePreset] =
    useState<ThemePreset>("editorial-minimal");
  const [accentHex, setAccentHex] = useState("#0F5D45");
  const [defaultLocale, setDefaultLocale] = useState<StoreLocale>("en");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: SyntheticEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/dashboard/store/provision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug,
          displayName,
          tagline,
          themePreset,
          accentHex,
          defaultLocale,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "Store provisioning failed.");
        return;
      }
      router.push("/");
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#FAF7F2] px-4 py-12">
      <div className="w-full max-w-lg rounded-2xl border border-[#E5E0D8] bg-white p-8 shadow-sm">
        <p className="text-xs font-medium uppercase tracking-wider text-[#0F5D45]">
          Store Onboarding Wizard
        </p>
        <h1 className="mt-1 text-2xl font-semibold text-[#16211D]">
          Launch your Haatghor storefront
        </h1>
        <p className="mt-1 text-sm text-[#16211D]/70">
          Your store subdomain slug is permanent once provisioned.
        </p>

        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="mt-6 space-y-4"
        >
          <div>
            <label
              htmlFor="store-slug"
              className="block text-sm font-medium text-[#16211D]"
            >
              Storefront Subdomain Slug
            </label>
            <input
              id="store-slug"
              type="text"
              required
              placeholder="kalam"
              value={slug}
              onChange={(e) => { setSlug(e.target.value.toLowerCase()); }}
              className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label
              htmlFor="store-name"
              className="block text-sm font-medium text-[#16211D]"
            >
              Store Display Name
            </label>
            <input
              id="store-name"
              type="text"
              required
              placeholder="Kalam Craft"
              value={displayName}
              onChange={(e) => { setDisplayName(e.target.value); }}
              className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label
              htmlFor="store-tagline"
              className="block text-sm font-medium text-[#16211D]"
            >
              Tagline
            </label>
            <input
              id="store-tagline"
              type="text"
              placeholder="Handloom Heritage & Eid Wear"
              value={tagline}
              onChange={(e) => { setTagline(e.target.value); }}
              className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="theme-preset"
                className="block text-sm font-medium text-[#16211D]"
              >
                Theme Preset
              </label>
              <select
                id="theme-preset"
                value={themePreset}
                onChange={(e) => { setThemePreset(e.target.value as ThemePreset); }}
                className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
              >
                {THEME_PRESETS.map((preset) => (
                  <option key={preset} value={preset}>
                    {preset}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="accent-hex"
                className="block text-sm font-medium text-[#16211D]"
              >
                Accent Color
              </label>
              <input
                id="accent-hex"
                type="color"
                value={accentHex}
                onChange={(e) => { setAccentHex(e.target.value); }}
                className="mt-1 h-9 w-full rounded-lg border border-[#E5E0D8] p-1"
              />
            </div>
            <div>
              <label
                htmlFor="default-locale"
                className="block text-sm font-medium text-[#16211D]"
              >
                Locale
              </label>
              <select
                id="default-locale"
                value={defaultLocale}
                onChange={(e) => { setDefaultLocale(e.target.value as StoreLocale); }
                }
                className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
              >
                <option value="en">English (en)</option>
                <option value="bn">Bangla (bn)</option>
              </select>
            </div>
          </div>

          {error && <p className="text-sm text-red-700">{error}</p>}
          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-lg bg-[#0F5D45] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#0B4A37] disabled:opacity-60"
          >
            {submitting ? "Provisioning store..." : "Provision Store"}
          </button>
        </form>
      </div>
    </main>
  );
}
