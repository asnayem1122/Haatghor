"use client";

import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";

interface CategoryRow {
  id: string;
  slug: string;
  nameEn: string;
  nameBn: string | null;
  sortOrder: number;
}

export function CategoriesManager({
  initialCategories,
  canEdit,
}: {
  initialCategories: CategoryRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initialCategories);
  const [slug, setSlug] = useState("");
  const [nameEn, setNameEn] = useState("");
  const [nameBn, setNameBn] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function handleCreate(e: SyntheticEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/dashboard/categories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug,
        nameEn,
        nameBn: nameBn.trim() || null,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      category?: CategoryRow;
      error?: string;
    };
    if (!res.ok || !data.category) {
      setError(data.error ?? "Failed to create category.");
      return;
    }
    setItems((prev) => [...prev, data.category as CategoryRow]);
    setSlug("");
    setNameEn("");
    setNameBn("");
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
          <h2 className="text-base font-semibold">Add Category</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-4">
            <input
              type="text"
              required
              placeholder="slug"
              value={slug}
              onChange={(e) => { setSlug(e.target.value.toLowerCase()); }}
              className="rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
            <input
              type="text"
              required
              placeholder="Name (English)"
              value={nameEn}
              onChange={(e) => { setNameEn(e.target.value); }}
              className="rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
            <input
              type="text"
              placeholder="Name (Bangla)"
              value={nameBn}
              onChange={(e) => { setNameBn(e.target.value); }}
              className="rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="inline-flex min-h-[40px] items-center justify-center rounded-lg bg-[#0F5D45] px-4 py-2 text-sm font-medium text-white"
            >
              Add Category
            </button>
          </div>
          {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
        </form>
      )}

      <div className="divide-y divide-[#E5E0D8] rounded-xl border border-[#E5E0D8] bg-white">
        {items.map((cat) => (
          <div
            key={cat.id}
            className="flex items-center justify-between px-4 py-3 text-sm"
          >
            <div>
              <p className="font-medium">{cat.nameEn}</p>
              {cat.nameBn && (
                <p className="text-xs text-[#16211D]/60">{cat.nameBn}</p>
              )}
            </div>
            <span className="font-mono text-xs text-[#16211D]/60">
              {cat.slug}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
