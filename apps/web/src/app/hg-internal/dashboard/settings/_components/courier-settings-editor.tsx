"use client";

import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";

export interface DashboardCourierConfigMasked {
  configured: boolean;
  provider: "steadfast";
  isActive: boolean;
  apiKeyLast4: string | null;
  secretKeyLast4: string | null;
  webhookSecretLast4: string | null;
}

export function CourierSettingsEditor({
  tenantId,
  initialConfig,
  isOwner,
  isActiveTenant,
}: {
  tenantId: string;
  initialConfig: DashboardCourierConfigMasked;
  isOwner: boolean;
  isActiveTenant: boolean;
}) {
  const router = useRouter();
  const canEdit = isOwner && isActiveTenant;

  const [config, setConfig] =
    useState<DashboardCourierConfigMasked>(initialConfig);
  const [isActive, setIsActive] = useState(initialConfig.isActive);
  const [apiKey, setApiKey] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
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
        provider: "steadfast";
        isActive: boolean;
        apiKey?: string;
        secretKey?: string;
        webhookSecret?: string;
      } = {
        provider: "steadfast",
        isActive,
      };
      if (apiKey.trim()) {
        payload.apiKey = apiKey.trim();
      }
      if (secretKey.trim()) {
        payload.secretKey = secretKey.trim();
      }
      if (webhookSecret.trim()) {
        payload.webhookSecret = webhookSecret.trim();
      }

      const res = await fetch("/api/dashboard/settings/courier", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        config?: DashboardCourierConfigMasked;
        error?: string;
      };
      if (!res.ok || !data.config) {
        setFeedback({
          ok: false,
          text: data.error ?? "Failed to update Steadfast courier settings.",
        });
        return;
      }

      setConfig(data.config);
      setIsActive(data.config.isActive);
      setApiKey("");
      setSecretKey("");
      setWebhookSecret("");
      setFeedback({
        ok: true,
        text: "Steadfast credentials encrypted and saved.",
      });
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      data-testid="courier-settings-section"
      className="space-y-4 rounded-xl border border-[#E5E0D8] bg-white p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">
            Courier Integration (Steadfast)
          </h2>
          <p className="text-xs text-[#16211D]/70">
            Credentials are encrypted at rest with AES-256-GCM and never
            returned in plaintext.
          </p>
        </div>
        <span
          data-testid="courier-config-badge"
          className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
            config.configured && config.isActive
              ? "bg-emerald-100 text-emerald-900"
              : "bg-stone-100 text-stone-700"
          }`}
        >
          {config.configured
            ? config.isActive
              ? "Configured · Active"
              : "Configured · Inactive"
            : "Not configured"}
        </span>
      </div>

      <div className="grid gap-3 rounded-lg border border-[#E5E0D8] bg-[#FAF7F2] p-3 text-xs sm:grid-cols-3">
        <div>
          <span className="text-[#16211D]/60">API Key:</span>{" "}
          <strong className="font-mono" data-testid="courier-api-last4">
            {config.apiKeyLast4 ? `••••${config.apiKeyLast4}` : "Not set"}
          </strong>
        </div>
        <div>
          <span className="text-[#16211D]/60">Secret Key:</span>{" "}
          <strong className="font-mono" data-testid="courier-secret-last4">
            {config.secretKeyLast4 ? `••••${config.secretKeyLast4}` : "Not set"}
          </strong>
        </div>
        <div>
          <span className="text-[#16211D]/60">Webhook Bearer:</span>{" "}
          <strong className="font-mono" data-testid="courier-webhook-last4">
            {config.webhookSecretLast4
              ? `••••${config.webhookSecretLast4}`
              : "Not set"}
          </strong>
        </div>
      </div>

      <p className="text-xs text-[#16211D]/70">
        Webhook endpoint path:{" "}
        <code className="rounded bg-[#FAF7F2] px-1.5 py-0.5 font-mono text-[11px]">
          /api/webhooks/courier/steadfast/{tenantId}
        </code>
      </p>

      {isOwner ? (
        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="space-y-3"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium">
                {config.configured ? "New API Key (optional)" : "API Key"}
              </label>
              <input
                type="password"
                data-testid="courier-api-key-input"
                autoComplete="off"
                disabled={!canEdit}
                required={!config.configured}
                placeholder={
                  config.configured ? "Leave blank to keep existing" : "min 8 chars"
                }
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                }}
                className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-medium">
                {config.configured ? "New Secret Key (optional)" : "Secret Key"}
              </label>
              <input
                type="password"
                data-testid="courier-secret-key-input"
                autoComplete="off"
                disabled={!canEdit}
                required={!config.configured}
                placeholder={
                  config.configured ? "Leave blank to keep existing" : "min 8 chars"
                }
                value={secretKey}
                onChange={(e) => {
                  setSecretKey(e.target.value);
                }}
                className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-medium">
                {config.configured
                  ? "New Webhook Secret (optional)"
                  : "Webhook Bearer Secret"}
              </label>
              <input
                type="password"
                data-testid="courier-webhook-secret-input"
                autoComplete="off"
                disabled={!canEdit}
                required={!config.configured}
                placeholder={
                  config.configured ? "Leave blank to keep existing" : "min 16 chars"
                }
                value={webhookSecret}
                onChange={(e) => {
                  setWebhookSecret(e.target.value);
                }}
                className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-xs"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-medium">
            <input
              type="checkbox"
              data-testid="courier-active-checkbox"
              disabled={!canEdit}
              checked={isActive}
              onChange={(e) => {
                setIsActive(e.target.checked);
              }}
            />
            Enable Steadfast Dispatch & Webhook Ingress
          </label>

          {canEdit && (
            <button
              type="submit"
              data-testid="courier-save-btn"
              disabled={saving}
              className="inline-flex min-h-[40px] items-center rounded-lg bg-[#0F5D45] px-4 py-2 text-xs font-medium text-white disabled:opacity-50"
            >
              {saving ? "Encrypting & Saving..." : "Save Courier Credentials"}
            </button>
          )}

          {feedback && (
            <p
              data-testid="courier-feedback"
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
          Only store owners can configure or rotate Steadfast API keys and
          webhook secrets.
        </p>
      )}
    </section>
  );
}
