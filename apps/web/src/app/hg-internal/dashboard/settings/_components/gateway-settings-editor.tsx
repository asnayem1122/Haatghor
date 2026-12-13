"use client";

import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";

export interface DashboardGatewayConfigMasked {
  configured: boolean;
  provider: "sslcommerz";
  isSandbox: boolean;
  isActive: boolean;
  storeIdLast4: string | null;
  storePasswdLast4: string | null;
}

export function GatewaySettingsEditor({
  tenantId,
  initialConfig,
  isOwner,
  isActiveTenant,
}: {
  tenantId: string;
  initialConfig: DashboardGatewayConfigMasked;
  isOwner: boolean;
  isActiveTenant: boolean;
}) {
  const router = useRouter();
  const canEdit = isOwner && isActiveTenant;

  const [config, setConfig] =
    useState<DashboardGatewayConfigMasked>(initialConfig);
  const [isSandbox, setIsSandbox] = useState(initialConfig.isSandbox);
  const [isActive, setIsActive] = useState(initialConfig.isActive);
  const [storeId, setStoreId] = useState("");
  const [storePasswd, setStorePasswd] = useState("");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  async function handleSubmit(e: SyntheticEvent): Promise<void> {
    e.preventDefault();
    if (!canEdit) {
      return;
    }
    setSaving(true);
    setFeedback(null);

    try {
      const payload: {
        provider: "sslcommerz";
        isSandbox: boolean;
        isActive: boolean;
        storeId?: string;
        storePasswd?: string;
      } = {
        provider: "sslcommerz",
        isSandbox,
        isActive,
      };
      if (storeId.trim()) {
        payload.storeId = storeId.trim();
      }
      if (storePasswd.trim()) {
        payload.storePasswd = storePasswd.trim();
      }

      const res = await fetch("/api/dashboard/settings/gateways", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        config?: DashboardGatewayConfigMasked;
        error?: string;
      };
      if (!res.ok || !data.config) {
        setFeedback({
          ok: false,
          text: data.error ?? "Failed to update SSLCommerz gateway settings.",
        });
        return;
      }

      setConfig(data.config);
      setIsSandbox(data.config.isSandbox);
      setIsActive(data.config.isActive);
      setStoreId("");
      setStorePasswd("");
      setFeedback({
        ok: true,
        text: "SSLCommerz credentials encrypted and saved.",
      });
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      data-testid="gateway-settings-section"
      className="space-y-4 rounded-xl border border-[#E5E0D8] bg-white p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">
            Online Payment Gateway — SSLCommerz
          </h2>
          <p className="text-xs text-[#16211D]/70">
            Accept cards and wallets directly into your SSLCommerz merchant
            account with zero platform custody.
          </p>
        </div>
        <span
          data-testid="gateway-config-badge"
          className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
            config.configured && config.isActive
              ? "bg-emerald-100 text-emerald-900"
              : "bg-stone-100 text-stone-700"
          }`}
        >
          {config.configured
            ? config.isActive
              ? `Configured · ${config.isSandbox ? "Sandbox" : "Live"}`
              : "Configured · Inactive"
            : "Not configured"}
        </span>
      </div>

      <div className="grid gap-3 rounded-lg border border-[#E5E0D8] bg-[#FAF7F2] p-3 text-xs sm:grid-cols-2">
        <div>
          <span className="text-[#16211D]/60">Store ID:</span>{" "}
          <strong className="font-mono" data-testid="gateway-store-id-last4">
            {config.storeIdLast4 ? `••••${config.storeIdLast4}` : "Not set"}
          </strong>
        </div>
        <div>
          <span className="text-[#16211D]/60">Store Password:</span>{" "}
          <strong
            className="font-mono"
            data-testid="gateway-store-passwd-last4"
          >
            {config.storePasswdLast4
              ? `••••${config.storePasswdLast4}`
              : "Not set"}
          </strong>
        </div>
      </div>

      <p className="text-xs text-[#16211D]/70">
        IPN webhook path:{" "}
        <code className="rounded bg-[#FAF7F2] px-1.5 py-0.5 font-mono text-[11px]">
          /api/webhooks/payment/sslcommerz/{tenantId}
        </code>
      </p>

      {isOwner ? (
        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="space-y-3"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium">
                {config.configured ? "New Store ID (optional)" : "Store ID"}
              </label>
              <input
                type="password"
                data-testid="gateway-store-id-input"
                autoComplete="off"
                disabled={!canEdit}
                required={!config.configured}
                placeholder={
                  config.configured
                    ? "Leave blank to keep existing"
                    : "min 3 chars"
                }
                value={storeId}
                onChange={(e) => {
                  setStoreId(e.target.value);
                }}
                className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-medium">
                {config.configured
                  ? "New Store Password (optional)"
                  : "Store Password"}
              </label>
              <input
                type="password"
                data-testid="gateway-store-passwd-input"
                autoComplete="off"
                disabled={!canEdit}
                required={!config.configured}
                placeholder={
                  config.configured
                    ? "Leave blank to keep existing"
                    : "min 4 chars"
                }
                value={storePasswd}
                onChange={(e) => {
                  setStorePasswd(e.target.value);
                }}
                className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                data-testid="gateway-sandbox-checkbox"
                disabled={!canEdit}
                checked={isSandbox}
                onChange={(e) => {
                  setIsSandbox(e.target.checked);
                }}
              />
              Use SSLCommerz Sandbox Environment
            </label>

            <label className="flex items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                data-testid="gateway-active-checkbox"
                disabled={!canEdit}
                checked={isActive}
                onChange={(e) => {
                  setIsActive(e.target.checked);
                }}
              />
              Enable SSLCommerz on Storefront Checkout
            </label>
          </div>

          {canEdit && (
            <button
              type="submit"
              data-testid="gateway-save-btn"
              disabled={saving}
              className="inline-flex min-h-[40px] items-center rounded-lg bg-[#0F5D45] px-4 py-2 text-xs font-medium text-white disabled:opacity-50"
            >
              {saving ? "Encrypting & Saving..." : "Save Gateway Settings"}
            </button>
          )}

          {feedback && (
            <p
              data-testid="gateway-feedback"
              className={`text-xs font-medium ${
                feedback.ok ? "text-[#0F5D45]" : "text-red-700"
              }`}
            >
              {feedback.text}
            </p>
          )}
        </form>
      ) : (
        <p className="text-xs text-[#16211D]/70">
          Only store owners can configure or rotate SSLCommerz credentials.
        </p>
      )}
    </section>
  );
}
