"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function AcceptInviteClient({ invitationId }: { invitationId: string }) {
  const router = useRouter();
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleAccept() {
    setError(null);
    setAccepting(true);
    try {
      const res = await fetch("/api/auth/organization/accept-invitation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invitationId }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          message?: string;
        };
        setError(data.message ?? "Could not accept invitation.");
        return;
      }
      router.push("/");
      router.refresh();
    } finally {
      setAccepting(false);
    }
  }

  return (
    <div className="w-full max-w-md rounded-2xl border border-[#E5E0D8] bg-white p-8 shadow-sm">
      <p className="text-xs font-medium uppercase tracking-wider text-[#0F5D45]">
        Store Invitation
      </p>
      <h1 className="mt-1 text-xl font-semibold text-[#16211D]">
        Join store workspace
      </h1>
      <p className="mt-2 text-sm text-[#16211D]/70">
        Accept this invitation to access the merchant dashboard.
      </p>
      {error && <p className="mt-3 text-sm text-red-700">{error}</p>}
      <button
        type="button"
        disabled={accepting}
        onClick={() => {
          void handleAccept();
        }}
        className="mt-6 w-full rounded-lg bg-[#0F5D45] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#0B4A37]"
      >
        {accepting ? "Joining..." : "Accept Invitation"}
      </button>
    </div>
  );
}
