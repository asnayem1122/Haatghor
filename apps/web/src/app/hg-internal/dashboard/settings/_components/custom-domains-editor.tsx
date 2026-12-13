"use client";

import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";

export interface DashboardDomainItem {
  id: string;
  hostname: string;
  verificationToken: string | null;
  verifiedAt: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
}

export function CustomDomainsEditor({
  initialDomains,
  expectedCnameTarget,
  isOwner,
  isActiveTenant,
}: {
  initialDomains: DashboardDomainItem[];
  expectedCnameTarget: string;
  isOwner: boolean;
  isActiveTenant: boolean;
}) {
  const router = useRouter();
  const canEdit = isOwner && isActiveTenant;

  const [domainsList, setDomainsList] =
    useState<DashboardDomainItem[]>(initialDomains);
  const [hostnameInput, setHostnameInput] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(
    null,
  );

  async function refreshDomains(): Promise<void> {
    const res = await fetch("/api/dashboard/domains");
    if (res.ok) {
      const data = (await res.json()) as { domains?: DashboardDomainItem[] };
      if (data.domains) {
        setDomainsList(data.domains);
      }
    }
    router.refresh();
  }

  async function handleAddDomain(e: SyntheticEvent): Promise<void> {
    e.preventDefault();
    if (!canEdit || !hostnameInput.trim()) {
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/dashboard/domains", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hostname: hostnameInput.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        domain?: DashboardDomainItem;
        error?: string;
      };
      if (!res.ok || !data.domain) {
        setFeedback({
          ok: false,
          text: data.error ?? "Failed to register custom domain.",
        });
        return;
      }
      setHostnameInput("");
      await refreshDomains();
      setFeedback({
        ok: true,
        text: `Added ${data.domain.hostname}. Publish the DNS TXT & CNAME records below, then click Verify.`,
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerify(domainId: string, hostname: string): Promise<void> {
    if (!canEdit) {
      return;
    }
    setBusyId(domainId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/dashboard/domains/${domainId}/verify`, {
        method: "POST",
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      await refreshDomains();
      if (!res.ok) {
        setFeedback({
          ok: false,
          text: data.error ?? `DNS verification failed for ${hostname}.`,
        });
        return;
      }
      setFeedback({
        ok: true,
        text: `${hostname} verified and active.`,
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(domainId: string, hostname: string): Promise<void> {
    if (!canEdit) {
      return;
    }
    setBusyId(domainId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/dashboard/domains/${domainId}`, {
        method: "DELETE",
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFeedback({
          ok: false,
          text: data.error ?? `Failed to delete ${hostname}.`,
        });
        return;
      }
      await refreshDomains();
      setFeedback({ ok: true, text: `Removed ${hostname}.` });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section
      data-testid="custom-domains-section"
      className="space-y-4 rounded-xl border border-[#E5E0D8] bg-white p-6"
    >
      <div>
        <h2 className="text-base font-semibold">Custom Domain</h2>
        <p className="text-xs text-[#16211D]/70">
          Connect your own domain to serve your storefront. Add a TXT record for
          verification and a CNAME record pointing to{" "}
          <code className="rounded bg-[#FAF7F2] px-1.5 py-0.5 font-mono text-[11px]">
            {expectedCnameTarget}
          </code>
          .
        </p>
      </div>

      {isOwner ? (
        <form
          onSubmit={(e) => {
            void handleAddDomain(e);
          }}
          className="flex flex-wrap gap-2"
        >
          <input
            type="text"
            data-testid="domain-hostname-input"
            disabled={!canEdit || submitting}
            required
            placeholder="shop.yourbrand.com"
            value={hostnameInput}
            onChange={(e) => {
              setHostnameInput(e.target.value);
            }}
            className="min-w-[240px] flex-1 rounded-lg border border-[#E5E0D8] px-3 py-2 text-xs"
          />
          <button
            type="submit"
            data-testid="domain-add-btn"
            disabled={!canEdit || submitting}
            className="inline-flex min-h-[40px] items-center rounded-lg bg-[#0F5D45] px-4 py-2 text-xs font-medium text-white disabled:opacity-50"
          >
            {submitting ? "Adding..." : "Add Domain"}
          </button>
        </form>
      ) : (
        <p className="text-xs text-[#16211D]/70">
          Only store owners can add, verify, or remove custom domains.
        </p>
      )}

      {feedback && (
        <p
          data-testid="domain-feedback"
          className={`text-xs font-medium ${
            feedback.ok ? "text-[#0F5D45]" : "text-red-700"
          }`}
        >
          {feedback.text}
        </p>
      )}

      {domainsList.length === 0 ? (
        <p className="text-xs text-[#16211D]/60">
          No custom domains configured yet.
        </p>
      ) : (
        <div className="space-y-3">
          {domainsList.map((d) => (
            <div
              key={d.id}
              data-testid={`domain-card-${d.hostname}`}
              className="space-y-2 rounded-lg border border-[#E5E0D8] bg-[#FAF7F2] p-4 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold">{d.hostname}</span>
                  <span
                    data-testid={`domain-status-${d.hostname}`}
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      d.verifiedAt
                        ? "bg-emerald-100 text-emerald-900"
                        : "bg-amber-100 text-amber-900"
                    }`}
                  >
                    {d.verifiedAt ? "Verified" : "Pending DNS"}
                  </span>
                </div>

                {isOwner && (
                  <div className="flex gap-2">
                    {!d.verifiedAt && (
                      <button
                        type="button"
                        data-testid={`domain-verify-btn-${d.hostname}`}
                        disabled={!canEdit || busyId !== null}
                        onClick={() => {
                          void handleVerify(d.id, d.hostname);
                        }}
                        className="rounded-lg bg-[#0F5D45] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                      >
                        {busyId === d.id ? "Checking DNS..." : "Verify DNS"}
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid={`domain-delete-btn-${d.hostname}`}
                      disabled={!canEdit || busyId !== null}
                      onClick={() => {
                        void handleDelete(d.id, d.hostname);
                      }}
                      className="rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-800 disabled:opacity-50"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>

              {!d.verifiedAt && d.verificationToken && (
                <div className="space-y-1 rounded border border-[#E5E0D8] bg-white p-2.5 text-[11px]">
                  <p>
                    <strong>TXT Host:</strong>{" "}
                    <code className="font-mono">
                      _haatghor-verify.{d.hostname}
                    </code>
                  </p>
                  <p>
                    <strong>TXT Value:</strong>{" "}
                    <code
                      data-testid={`domain-txt-value-${d.hostname}`}
                      className="font-mono"
                    >
                      haatghor-verify={d.verificationToken}
                    </code>
                  </p>
                  <p>
                    <strong>CNAME Target:</strong>{" "}
                    <code className="font-mono">
                      {d.hostname} &rarr; {expectedCnameTarget}
                    </code>
                  </p>
                </div>
              )}

              {d.lastError && !d.verifiedAt && (
                <p
                  data-testid={`domain-error-${d.hostname}`}
                  className="text-[11px] font-medium text-red-700"
                >
                  Last DNS check: {d.lastError}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
