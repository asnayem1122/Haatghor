"use client";

import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";
import { formatBdtFromPaisa, type DiscountType } from "@haatghor/shared";

interface CouponRow {
  id: string;
  code: string;
  discountType: string;
  discountValue: number;
  minOrderPaisa: number;
  usedCount: number;
  maxUses: number | null;
  isActive: boolean;
}

export function CouponsManager({
  initialCoupons,
  canEdit,
}: {
  initialCoupons: CouponRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [items, setItems] = useState<CouponRow[]>(initialCoupons);
  const [code, setCode] = useState("");
  const [discountType, setDiscountType] =
    useState<DiscountType>("fixed_paisa");
  const [discountValue, setDiscountValue] = useState("20000");
  const [minOrderPaisa, setMinOrderPaisa] = useState("100000");
  const [error, setError] = useState<string | null>(null);

  async function handleCreate(e: SyntheticEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/dashboard/coupons", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        code,
        discountType,
        discountValue: Number(discountValue),
        minOrderPaisa: Number(minOrderPaisa),
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      coupon?: CouponRow;
      error?: string;
    };
    if (!res.ok || !data.coupon) {
      setError(data.error ?? "Failed to create coupon.");
      return;
    }
    setItems((prev) => [data.coupon as CouponRow, ...prev]);
    setCode("");
    router.refresh();
  }

  return (
    <div className="space-y-6">
      {canEdit && (
        <form
          onSubmit={(e) => {
            void handleCreate(e);
          }}
          className="rounded-xl border border-[#E5E0D8] bg-white p-5"
        >
          <h2 className="text-base font-semibold">Create Coupon</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-5">
            <input
              type="text"
              required
              placeholder="EID200"
              value={code}
              onChange={(e) => { setCode(e.target.value.toUpperCase()); }}
              className="rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
            <select
              value={discountType}
              onChange={(e) => { setDiscountType(e.target.value as DiscountType); }}
              className="rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            >
              <option value="fixed_paisa">fixed_paisa</option>
              <option value="percent_bps">percent_bps</option>
            </select>
            <input
              type="number"
              min="1"
              value={discountValue}
              onChange={(e) => { setDiscountValue(e.target.value); }}
              className="rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
            <input
              type="number"
              min="0"
              value={minOrderPaisa}
              onChange={(e) => { setMinOrderPaisa(e.target.value); }}
              className="rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="rounded-lg bg-[#0F5D45] px-4 py-2 text-sm font-medium text-white"
            >
              Create
            </button>
          </div>
          {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
        </form>
      )}

      <div className="divide-y divide-[#E5E0D8] rounded-xl border border-[#E5E0D8] bg-white">
        {items.map((c) => (
          <div
            key={c.id}
            className="flex items-center justify-between px-4 py-3 text-sm"
          >
            <div>
              <p className="font-mono font-semibold">{c.code}</p>
              <p className="text-xs text-[#16211D]/60">
                Min order: {formatBdtFromPaisa(c.minOrderPaisa)} · Used:{" "}
                {c.usedCount}
                {c.maxUses !== null ? ` / ${String(c.maxUses)}` : ""}
              </p>
            </div>
            <span className="text-xs font-medium text-[#0F5D45]">
              {c.discountType === "fixed_paisa"
                ? formatBdtFromPaisa(c.discountValue)
                : `${(c.discountValue / 100).toFixed(2)}%`}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
