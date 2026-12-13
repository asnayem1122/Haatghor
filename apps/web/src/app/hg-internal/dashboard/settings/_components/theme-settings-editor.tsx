"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";
import {
  THEME_PRESETS,
  type StoreLocale,
  type ThemePreset,
} from "@haatghor/shared";
import { MediaUploader } from "../../_components/media-uploader";

export function ThemeSettingsEditor({
  initialProfile,
  initialLogoUrl,
  canEdit,
}: {
  initialProfile: {
    displayName: string;
    tagline: string;
    themePreset: string;
    accentHex: string;
    defaultLocale: string;
    supportPhone: string | null;
    storeAddress: string;
  };
  initialLogoUrl: string | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [displayName, setDisplayName] = useState(initialProfile.displayName);
  const [tagline, setTagline] = useState(initialProfile.tagline);
  const [themePreset, setThemePreset] = useState<ThemePreset>(
    initialProfile.themePreset as ThemePreset,
  );
  const [accentHex, setAccentHex] = useState(initialProfile.accentHex);
  const [defaultLocale, setDefaultLocale] = useState<StoreLocale>(
    initialProfile.defaultLocale as StoreLocale,
  );
  const [supportPhone, setSupportPhone] = useState(
    initialProfile.supportPhone ?? "",
  );
  const [storeAddress, setStoreAddress] = useState(
    initialProfile.storeAddress,
  );
  const [logoUrl, setLogoUrl] = useState<string | null>(initialLogoUrl);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  async function handleSave(e: SyntheticEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/dashboard/store/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayName,
          tagline,
          themePreset,
          accentHex,
          defaultLocale,
          supportPhone,
          storeAddress,
        }),
      });
      if (res.ok) {
        setMessage("Store settings updated.");
        router.refresh();
      } else {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorMsg(data.error ?? "Failed to update store settings.");
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <form
        onSubmit={(e) => {
          void handleSave(e);
        }}
        className="space-y-4 rounded-xl border border-[#E5E0D8] bg-white p-6"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-sm font-medium">Display Name</label>
            <input
              type="text"
              disabled={!canEdit}
              value={displayName}
              onChange={(e) => { setDisplayName(e.target.value); }}
              className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium">Tagline</label>
            <input
              type="text"
              disabled={!canEdit}
              value={tagline}
              onChange={(e) => { setTagline(e.target.value); }}
              className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-sm font-medium">Theme Preset</label>
            <select
              disabled={!canEdit}
              value={themePreset}
              onChange={(e) => { setThemePreset(e.target.value as ThemePreset); }}
              className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            >
              {THEME_PRESETS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium">Accent Hex</label>
            <input
              type="color"
              disabled={!canEdit}
              value={accentHex}
              onChange={(e) => { setAccentHex(e.target.value); }}
              className="mt-1 h-9 w-full rounded-lg border border-[#E5E0D8] p-1"
            />
          </div>
          <div>
            <label className="block text-sm font-medium">Default Locale</label>
            <select
              disabled={!canEdit}
              value={defaultLocale}
              onChange={(e) => { setDefaultLocale(e.target.value as StoreLocale); }}
              className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            >
              <option value="en">English (en)</option>
              <option value="bn">Bangla (bn)</option>
            </select>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="settings-support-phone"
              className="block text-sm font-medium"
            >
              Invoice Support Phone (Optional)
            </label>
            <input
              id="settings-support-phone"
              data-testid="settings-support-phone"
              type="tel"
              placeholder="01711000000"
              disabled={!canEdit}
              value={supportPhone}
              onChange={(e) => { setSupportPhone(e.target.value); }}
              className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label
              htmlFor="settings-store-address"
              className="block text-sm font-medium"
            >
              Store / Dispatch Address (Invoice Header)
            </label>
            <input
              id="settings-store-address"
              data-testid="settings-store-address"
              type="text"
              placeholder="House 10, Road 4, Banani, Dhaka"
              disabled={!canEdit}
              value={storeAddress}
              onChange={(e) => { setStoreAddress(e.target.value); }}
              className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
          </div>
        </div>

        {canEdit && (
          <button
            type="submit"
            disabled={saving}
            data-testid="settings-save-profile"
            className="inline-flex min-h-[40px] items-center rounded-lg bg-[#0F5D45] px-4 py-2 text-sm font-medium text-white"
          >
            {saving ? "Saving..." : "Save Appearance & Store Info"}
          </button>
        )}
        {errorMsg && (
          <p className="text-xs font-medium text-red-700">{errorMsg}</p>
        )}
        {message && (
          <p className="text-xs font-medium text-[#0F5D45]">{message}</p>
        )}
      </form>

      <section className="rounded-xl border border-[#E5E0D8] bg-white p-6">
        <h2 className="text-base font-semibold">Store Logo</h2>
        {logoUrl && (
          <div className="mt-3">
            <Image
              src={logoUrl}
              alt={displayName}
              width={96}
              height={96}
              className="h-24 w-24 rounded-lg border border-[#E5E0D8] object-contain"
            />
          </div>
        )}
        {canEdit && (
          <div className="mt-4">
            <MediaUploader
              purpose="logo"
              onUploaded={(res) => {
                setLogoUrl(res.publicUrl);
                router.refresh();
              }}
            />
          </div>
        )}
      </section>
    </div>
  );
}
