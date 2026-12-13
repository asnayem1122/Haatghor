"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";

interface ProductRow {
  id: string;
  slug: string;
  titleEn: string;
  titleBn: string | null;
  status: string;
  categoryId: string;
}

interface CategoryOption {
  id: string;
  nameEn: string;
  slug: string;
}

export function ProductsManager({
  initialProducts,
  categories,
  canEdit,
}: {
  initialProducts: ProductRow[];
  categories: CategoryOption[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [items, setItems] = useState<ProductRow[]>(initialProducts);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);

  const [titleEn, setTitleEn] = useState("");
  const [titleBn, setTitleBn] = useState("");
  const [slug, setSlug] = useState("");
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [searchKeywords, setSearchKeywords] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSearch(e: SyntheticEvent) {
    e.preventDefault();
    setSearching(true);
    try {
      const url = query.trim()
        ? `/api/dashboard/products?q=${encodeURIComponent(query.trim())}`
        : "/api/dashboard/products";
      const res = await fetch(url);
      if (res.ok) {
        const data = (await res.json()) as { products: ProductRow[] };
        setItems(data.products);
      }
    } finally {
      setSearching(false);
    }
  }

  async function handleCreate(e: SyntheticEvent) {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const res = await fetch("/api/dashboard/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          categoryId,
          slug,
          titleEn,
          titleBn: titleBn.trim() || null,
          searchKeywords,
          status: "draft",
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        product?: ProductRow;
        error?: string;
      };
      if (!res.ok || !data.product) {
        setError(data.error ?? "Failed to create product.");
        return;
      }
      router.push(`/products/${data.product.id}`);
      router.refresh();
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-8">
      <form
        onSubmit={(e) => {
          void handleSearch(e);
        }}
        className="flex flex-wrap gap-3"
      >
        <input
          type="search"
          placeholder="Search English, Bangla, or Banglish (e.g. panjbi, পাঞ্জাবি)..."
          value={query}
          onChange={(e) => { setQuery(e.target.value); }}
          className="min-w-64 flex-1 rounded-lg border border-[#E5E0D8] bg-white px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={searching}
          className="rounded-lg bg-[#0F5D45] px-4 py-2 text-sm font-medium text-white hover:bg-[#0B4A37]"
        >
          {searching ? "Searching..." : "Search"}
        </button>
      </form>

      {canEdit && categories.length > 0 && (
        <form
          onSubmit={(e) => {
            void handleCreate(e);
          }}
          className="rounded-xl border border-[#E5E0D8] bg-white p-5"
        >
          <h2 className="text-base font-semibold">Add Product</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input
              type="text"
              required
              placeholder="Title (English)"
              value={titleEn}
              onChange={(e) => { setTitleEn(e.target.value); }}
              className="rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
            <input
              type="text"
              placeholder="Title (Bangla, optional)"
              value={titleBn}
              onChange={(e) => { setTitleBn(e.target.value); }}
              className="rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
            <input
              type="text"
              required
              placeholder="slug-name"
              value={slug}
              onChange={(e) => { setSlug(e.target.value.toLowerCase()); }}
              className="rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
            <select
              value={categoryId}
              onChange={(e) => { setCategoryId(e.target.value); }}
              className="rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nameEn}
                </option>
              ))}
            </select>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <input
              type="text"
              placeholder="Search keywords / Banglish aliases"
              value={searchKeywords}
              onChange={(e) => { setSearchKeywords(e.target.value); }}
              className="min-w-64 flex-1 rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={creating}
              className="inline-flex min-h-[40px] items-center rounded-lg bg-[#0F5D45] px-4 py-2 text-sm font-medium text-white hover:bg-[#0B4A37]"
            >
              {creating ? "Creating..." : "Create Product"}
            </button>
          </div>
          {error && <p className="mt-2 text-xs text-red-700">{error}</p>}
        </form>
      )}

      <div className="overflow-x-auto rounded-xl border border-[#E5E0D8] bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-[#E5E0D8] bg-[#FAF7F2] text-xs uppercase text-[#16211D]/60">
            <tr>
              <th className="px-2.5 py-3 sm:px-4">Product</th>
              <th className="hidden px-4 py-3 sm:table-cell">Slug</th>
              <th className="px-2.5 py-3 sm:px-4">Status</th>
              <th className="px-2.5 py-3 text-right sm:px-4">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5E0D8]">
            {items.map((item) => (
              <tr key={item.id}>
                <td className="px-2.5 py-3 sm:px-4">
                  <p className="font-medium">{item.titleEn}</p>
                  {item.titleBn && (
                    <p className="text-xs text-[#16211D]/60">{item.titleBn}</p>
                  )}
                </td>
                <td className="hidden px-4 py-3 font-mono text-xs sm:table-cell">{item.slug}</td>
                <td className="px-2.5 py-3 sm:px-4">
                  <span className="rounded-full bg-[#FAF7F2] px-2.5 py-0.5 text-xs font-medium capitalize">
                    {item.status}
                  </span>
                </td>
                <td className="px-2.5 py-3 text-right sm:px-4">
                  <Link
                    href={`/products/${item.id}`}
                    className="inline-flex min-h-[40px] items-center px-2 font-medium text-[#0F5D45] underline"
                  >
                    Manage
                  </Link>
                </td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr>
                <td
                  colSpan={4}
                  className="px-4 py-8 text-center text-sm text-[#16211D]/60"
                >
                  No products found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
