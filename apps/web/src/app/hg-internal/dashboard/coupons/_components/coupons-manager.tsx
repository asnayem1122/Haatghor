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
          <div className="mt-3 grid items-end gap-3 sm:grid-cols-5">
            <div>
              <label
                htmlFor="coupon-code"
                className="mb-1 block text-xs font-medium text-[#16211D]/70"
              >
                Code
              </label>
              <input
                id="coupon-code"
                type="text"
                required
                placeholder="EID200"
                value={code}
                onChange={(e) => { setCode(e.target.value.toUpperCase()); }}
                className="w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="coupon-type"
                className="mb-1 block text-xs font-medium text-[#16211D]/70"
              >
                Discount Type
              </label>
              <select
                id="coupon-type"
                value={discountType}
                onChange={(e) => { setDiscountType(e.target.value as DiscountType); }}
                className="w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
              >
                <option value="fixed_paisa">Fixed (Paisa)</option>
                <option value="percent_bps">Percent (Bps)</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="coupon-value"
                className="mb-1 block text-xs font-medium text-[#16211D]/70"
              >
                Value (Paisa / Bps)
              </label>
              <input
                id="coupon-value"
                type="number"
                min="1"
                required
                placeholder="20000"
                value={discountValue}
                onChange={(e) => { setDiscountValue(e.target.value); }}
                className="w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="coupon-min-order"
                className="mb-1 block text-xs font-medium text-[#16211D]/70"
              >
                Min Order (Paisa)
              </label>
              <input
                id="coupon-min-order"
                type="number"
                min="0"
                required
                placeholder="100000"
                value={minOrderPaisa}
                onChange={(e) => { setMinOrderPaisa(e.target.value); }}
                className="w-full rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
              />
            </div>
            <button
              type="submit"
              className="min-h-[40px] rounded-lg bg-[#0F5D45] px-4 py-2 text-sm font-medium text-white"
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
