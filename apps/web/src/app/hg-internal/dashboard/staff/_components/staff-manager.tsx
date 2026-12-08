"use client";

import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";

interface MemberRow {
  id: string;
  userId: string;
  role: string;
  user?: { name?: string; email?: string };
}

export function StaffManager({
  initialMembers,
}: {
  initialMembers: MemberRow[];
}) {
  const router = useRouter();
  const [members, setMembers] = useState<MemberRow[]>(initialMembers);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"manager" | "packer">("manager");
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleInvite(e: SyntheticEvent) {
    e.preventDefault();
    setError(null);
    setInviteUrl(null);
    const res = await fetch("/api/dashboard/staff", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, role }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      inviteUrl?: string;
      error?: string;
    };
    if (!res.ok || !data.inviteUrl) {
      setError(data.error ?? "Failed to create invite.");
      return;
    }
    setInviteUrl(data.inviteUrl);
    setEmail("");
    router.refresh();
  }

  async function handleRemove(memberId: string) {
    const res = await fetch(`/api/dashboard/staff/${memberId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setMembers((prev) => prev.filter((m) => m.id !== memberId));
      router.refresh();
    }
  }

  return (
    <div className="space-y-6">
      <form
        onSubmit={(e) => {
          void handleInvite(e);
        }}
        className="rounded-xl border border-[#E5E0D8] bg-white p-5"
      >
        <h2 className="text-base font-semibold">Invite Teammate</h2>
        <div className="mt-3 flex flex-wrap gap-3">
          <input
            type="email"
            required
            placeholder="teammate@example.com"
            value={email}
            onChange={(e) => { setEmail(e.target.value); }}
            className="min-w-64 flex-1 rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
          />
          <select
            value={role}
            onChange={(e) => { setRole(e.target.value as "manager" | "packer"); }}
            className="rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
          >
            <option value="manager">manager</option>
            <option value="packer">packer</option>
          </select>
          <button
            type="submit"
            className="rounded-lg bg-[#0F5D45] px-4 py-2 text-sm font-medium text-white"
          >
            Generate Invite Link
          </button>
        </div>
        {inviteUrl && (
          <div className="mt-3 rounded-lg border border-[#0F5D45]/30 bg-[#0F5D45]/5 p-3 text-xs">
            <p className="font-medium text-[#0F5D45]">
              Share this invite link with your teammate:
            </p>
            <code className="mt-1 block break-all font-mono">{inviteUrl}</code>
          </div>
        )}
        {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
      </form>

      <div className="divide-y divide-[#E5E0D8] rounded-xl border border-[#E5E0D8] bg-white">
        {members.map((m) => (
          <div
            key={m.id}
            className="flex items-center justify-between px-4 py-3 text-sm"
          >
            <div>
              <p className="font-medium">{m.user?.name ?? m.userId}</p>
              <p className="text-xs text-[#16211D]/60">
                {m.user?.email ?? ""} · {m.role}
              </p>
            </div>
            {m.role !== "owner" && (
              <button
                type="button"
                onClick={() => {
                  void handleRemove(m.id);
                }}
                className="text-xs text-red-700 underline"
              >
                Remove
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
