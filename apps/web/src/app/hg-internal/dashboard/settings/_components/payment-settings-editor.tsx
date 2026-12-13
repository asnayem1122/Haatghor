"use client";

import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";
import {
  MFS_ACCOUNT_TYPES,
  MFS_PROVIDERS,
  type MfsAccountType,
  type MfsProvider,
} from "@haatghor/shared";

export interface DashboardPaymentConfigItem {
  provider: MfsProvider;
  accountNumber: string;
  accountType: MfsAccountType;
  instructionsEn: string;
  instructionsBn: string;
  isActive: boolean;
}

interface ProviderDraft {
  accountNumber: string;
  accountType: MfsAccountType;
  instructionsEn: string;
  instructionsBn: string;
  isActive: boolean;
}

function buildInitialDrafts(
  configs: readonly DashboardPaymentConfigItem[],
): Record<MfsProvider, ProviderDraft> {
  const map = new Map(configs.map((c) => [c.provider, c]));
  const result = {} as Record<MfsProvider, ProviderDraft>;
  for (const provider of MFS_PROVIDERS) {
    const existing = map.get(provider);
    result[provider] = existing
      ? {
          accountNumber: existing.accountNumber,
          accountType: existing.accountType,
          instructionsEn: existing.instructionsEn,
          instructionsBn: existing.instructionsBn,
          isActive: existing.isActive,
        }
      : {
          accountNumber: "",
          accountType: "personal",
          instructionsEn: "",
          instructionsBn: "",
          isActive: false,
        };
  }
  return result;
}

export function PaymentSettingsEditor({
  initialConfigs,
  isOwner,
  isActiveTenant,
}: {
  initialConfigs: DashboardPaymentConfigItem[];
  isOwner: boolean;
  isActiveTenant: boolean;
}) {
  const router = useRouter();
  const canEdit = isOwner && isActiveTenant;
  const [drafts, setDrafts] = useState<Record<MfsProvider, ProviderDraft>>(() =>
    buildInitialDrafts(initialConfigs),
  );
  const [savingProvider, setSavingProvider] = useState<MfsProvider | null>(null);
  const [statusByProvider, setStatusByProvider] = useState<
    Partial<Record<MfsProvider, { ok: boolean; text: string } | undefined>>
  >({});

  function updateDraft(
    provider: MfsProvider,
    patch: Partial<ProviderDraft>,
  ): void {
    setDrafts((prev) => ({
      ...prev,
      [provider]: { ...prev[provider], ...patch },
    }));
  }

  async function handleSaveProvider(
    e: SyntheticEvent,
    provider: MfsProvider,
  ): Promise<void> {
    e.preventDefault();
    if (!canEdit) {
      return;
    }
    setSavingProvider(provider);
    setStatusByProvider((prev) => ({ ...prev, [provider]: undefined }));

    try {
      const draft = drafts[provider];
      const res = await fetch("/api/dashboard/settings/payments", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          accountNumber: draft.accountNumber,
          accountType: draft.accountType,
          instructionsEn: draft.instructionsEn,
          instructionsBn: draft.instructionsBn,
          isActive: draft.isActive,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setStatusByProvider((prev) => ({
          ...prev,
          [provider]: {
            ok: false,
            text: data.error ?? `Failed to save ${provider.toUpperCase()} config.`,
          },
        }));
        return;
      }

      setStatusByProvider((prev) => ({
        ...prev,
        [provider]: {
          ok: true,
          text: `${provider.toUpperCase()} settings saved.`,
        },
      }));
      router.refresh();
    } finally {
      setSavingProvider(null);
    }
  }

  return (
    <section
      data-testid="payment-settings-section"
      className="space-y-4 rounded-xl border border-[#E5E0D8] bg-white p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">
            Manual MFS Wallets (bKash / Nagad / Rocket)
          </h2>
          <p className="text-xs text-[#16211D]/70">
            Active wallets appear on storefront checkout and are invalidated
            via the tenant payment cache.
          </p>
        </div>
        {!isOwner && (
          <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-900">
            Owner-only edits
          </span>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {MFS_PROVIDERS.map((provider) => {
          const draft = drafts[provider];
          const feedback = statusByProvider[provider];
          return (
            <form
              key={provider}
              data-testid={`payment-config-form-${provider}`}
              onSubmit={(e) => {
                void handleSaveProvider(e, provider);
              }}
              className="space-y-3 rounded-lg border border-[#E5E0D8] bg-[#FAF7F2]/60 p-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold uppercase">{provider}</h3>
                <label className="flex items-center gap-1.5 text-xs font-medium">
                  <input
                    type="checkbox"
                    data-testid={`payment-active-${provider}`}
                    disabled={!canEdit}
                    checked={draft.isActive}
                    onChange={(e) => {
                      updateDraft(provider, { isActive: e.target.checked });
                    }}
                  />
                  Active
                </label>
              </div>

              <div>
                <label className="block text-xs font-medium">
                  Account Number (01XXXXXXXXX)
                </label>
                <input
                  type="tel"
                  data-testid={`payment-account-${provider}`}
                  required
                  placeholder="01711000101"
                  disabled={!canEdit}
                  value={draft.accountNumber}
                  onChange={(e) => {
                    updateDraft(provider, { accountNumber: e.target.value });
                  }}
                  className="mt-1 w-full rounded-lg border border-[#E5E0D8] bg-white px-2.5 py-1.5 font-mono text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium">
                  Account Type
                </label>
                <select
                  data-testid={`payment-type-${provider}`}
                  disabled={!canEdit}
                  value={draft.accountType}
                  onChange={(e) => {
                    updateDraft(provider, {
                      accountType: e.target.value as MfsAccountType,
                    });
                  }}
                  className="mt-1 w-full rounded-lg border border-[#E5E0D8] bg-white px-2.5 py-1.5 text-xs"
                >
                  {MFS_ACCOUNT_TYPES.map((accType) => (
                    <option key={accType} value={accType}>
                      {accType}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium">
                  Instructions (EN)
                </label>
                <textarea
                  rows={2}
                  data-testid={`payment-instructions-en-${provider}`}
                  disabled={!canEdit}
                  value={draft.instructionsEn}
                  onChange={(e) => {
                    updateDraft(provider, { instructionsEn: e.target.value });
                  }}
                  className="mt-1 w-full rounded-lg border border-[#E5E0D8] bg-white px-2.5 py-1.5 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium">
                  Instructions (BN)
                </label>
                <textarea
                  rows={2}
                  data-testid={`payment-instructions-bn-${provider}`}
                  disabled={!canEdit}
                  value={draft.instructionsBn}
                  onChange={(e) => {
                    updateDraft(provider, { instructionsBn: e.target.value });
                  }}
                  className="mt-1 w-full rounded-lg border border-[#E5E0D8] bg-white px-2.5 py-1.5 text-xs"
                />
              </div>

              {canEdit && (
                <button
                  type="submit"
                  data-testid={`payment-save-${provider}`}
                  disabled={savingProvider === provider}
                  className="inline-flex min-h-[40px] w-full items-center justify-center rounded-lg bg-[#0F5D45] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                >
                  {savingProvider === provider
                    ? "Saving..."
                    : `Save ${provider.toUpperCase()}`}
                </button>
              )}

              {feedback && (
                <p
                  data-testid={`payment-feedback-${provider}`}
                  className={`text-xs font-medium ${
                    feedback.ok ? "text-[#0F5D45]" : "text-red-700"
                  }`}
                >
                  {feedback.text}
                </p>
              )}
            </form>
          );
        })}
      </div>
    </section>
  );
}
