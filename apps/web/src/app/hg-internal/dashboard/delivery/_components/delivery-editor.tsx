"use client";

import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";
import { takaToPaisa, type DeliveryZone } from "@haatghor/shared";

interface RuleRow {
  zone: DeliveryZone;
  feePaisa: number;
  freeShippingThresholdPaisa: number | null;
}

const ZONE_LABELS: Record<DeliveryZone, string> = {
  inside_dhaka: "Inside Dhaka",
  sub_dhaka: "Sub-Dhaka (Gazipur / Savar / Narayanganj)",
  outside_dhaka: "Outside Dhaka",
};

export function DeliveryEditor({
  initialRules,
  canEdit,
}: {
  initialRules: RuleRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [rules, setRules] = useState<RuleRow[]>(initialRules);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  function updateFee(zone: DeliveryZone, takaStr: string) {
    const feePaisa = takaToPaisa(Math.max(0, Number(takaStr || 0)));
    setRules((prev) =>
      prev.map((r) => (r.zone === zone ? { ...r, feePaisa } : r)),
    );
  }

  function updateThreshold(zone: DeliveryZone, takaStr: string) {
    const threshold =
      takaStr.trim() === ""
        ? null
        : takaToPaisa(Math.max(0, Number(takaStr)));
    setRules((prev) =>
      prev.map((r) =>
        r.zone === zone ? { ...r, freeShippingThresholdPaisa: threshold } : r,
      ),
    );
  }

  async function handleSave(e: SyntheticEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/dashboard/delivery", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rules }),
      });
      if (res.ok) {
        setMessage("Delivery rules saved.");
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        void handleSave(e);
      }}
      className="space-y-4 rounded-xl border border-[#E5E0D8] bg-white p-6"
    >
      {rules.map((rule) => (
        <div
          key={rule.zone}
          className="grid gap-3 border-b border-[#E5E0D8] pb-4 last:border-b-0 sm:grid-cols-3"
        >
          <div>
            <p className="text-sm font-medium">{ZONE_LABELS[rule.zone]}</p>
            <p className="font-mono text-xs text-[#16211D]/60">{rule.zone}</p>
          </div>
          <div>
            <label className="block text-xs text-[#16211D]/70">
              Flat Fee (BDT)
            </label>
            <input
              type="number"
              min="0"
              disabled={!canEdit}
              value={Math.round(rule.feePaisa / 100)}
              onChange={(e) => { updateFee(rule.zone, e.target.value); }}
              className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-[#16211D]/70">
              Free Shipping Above (BDT, optional)
            </label>
            <input
              type="number"
              min="0"
              disabled={!canEdit}
              value={
                rule.freeShippingThresholdPaisa === null
                  ? ""
                  : Math.round(rule.freeShippingThresholdPaisa / 100)
              }
              onChange={(e) => { updateThreshold(rule.zone, e.target.value); }}
              className="mt-1 w-full rounded-lg border border-[#E5E0D8] px-3 py-1.5 text-sm"
            />
          </div>
        </div>
      ))}
      {canEdit && (
        <button
          type="submit"
          disabled={saving}
          className="inline-flex min-h-[40px] items-center rounded-lg bg-[#0F5D45] px-4 py-2 text-sm font-medium text-white"
        >
          {saving ? "Saving..." : "Save Delivery Rules"}
        </button>
      )}
      {message && <p className="text-xs font-medium text-[#0F5D45]">{message}</p>}
    </form>
  );
}
