"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useState, type SyntheticEvent } from "react";
import {
  formatBdtFromPaisa,
  PRODUCT_STATUSES,
  takaToPaisa,
  type DiscountType,
  type ProductStatus,
} from "@haatghor/shared";
import { MediaUploader } from "../../../_components/media-uploader";

interface VariantRow {
  id: string;
  sku: string;
  title: string;
  optionsJson: { color_hex?: string };
  pricePaisa: number;
  stockQty: number;
}

interface MediaRow {
  id: string;
  storageKey: string;
  publicUrl: string;
  altText: string;
}

interface BundleRow {
  id: string;
  minQty: number;
  discountType: string;
  discountValue: number;
}

export function ProductDetailEditor({
  product,
  variants: initialVariants,
  media: initialMedia,
  bundles: initialBundles,
  canEdit,
}: {
  product: {
    id: string;
    titleEn: string;
    titleBn: string | null;
    status: string;
    searchKeywords: string;
    descriptionEn: string;
  };
  variants: VariantRow[];
  media: MediaRow[];
  bundles: BundleRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [status, setStatus] = useState<ProductStatus>(
    product.status as ProductStatus,
  );
  const [titleEn, setTitleEn] = useState(product.titleEn);
  const [saving, setSaving] = useState(false);

  const [variants, setVariants] = useState<VariantRow[]>(initialVariants);
  const [sku, setSku] = useState("");
  const [varTitle, setVarTitle] = useState("");
  const [colorHex, setColorHex] = useState("#1E3A8A");
  const [priceTaka, setPriceTaka] = useState("1500");
  const [stockQty, setStockQty] = useState("10");

  const [media, setMedia] = useState<MediaRow[]>(initialMedia);
  const [bundles, setBundles] = useState<BundleRow[]>(initialBundles);
  const [minQty, setMinQty] = useState("2");
  const [discountType, setDiscountType] =
    useState<DiscountType>("fixed_paisa");
  const [discountValue, setDiscountValue] = useState("20000");

  async function handleSaveProduct(e: SyntheticEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await fetch(`/api/dashboard/products/${product.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ titleEn, status }),
      });
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  async function handleAddVariant(e: SyntheticEvent) {
    e.preventDefault();
    const pricePaisa = takaToPaisa(Number(priceTaka));
    const res = await fetch(`/api/dashboard/products/${product.id}/variants`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sku,
        title: varTitle,
        optionsJson: { color_hex: colorHex },
        pricePaisa,
        stockQty: Number(stockQty),
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { variant: VariantRow };
      setVariants((prev) => [...prev, data.variant]);
      setSku("");
      setVarTitle("");
      router.refresh();
    }
  }

  async function handleDeleteMedia(mediaId: string) {
    const res = await fetch(`/api/dashboard/media/${mediaId}`, {
      method: "DELETE",
    });
    if (res.ok) {
      setMedia((prev) => prev.filter((m) => m.id !== mediaId));
      router.refresh();
    }
  }

  async function handleAddBundle(e: SyntheticEvent) {
    e.preventDefault();
    const res = await fetch("/api/dashboard/bundles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        productId: product.id,
        minQty: Number(minQty),
        discountType,
        discountValue: Number(discountValue),
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { bundle: BundleRow };
      setBundles((prev) => [...prev, data.bundle]);
      router.refresh();
    }
  }

  return (
    <div className="space-y-8">
      <form
        onSubmit={(e) => {
          void handleSaveProduct(e);
        }}
        className="rounded-xl border border-[#E5E0D8] bg-white p-5"
      >
        <h2 className="text-base font-semibold">General Details</h2>
        <div className="mt-4 flex flex-wrap gap-3">
          <input
            type="text"
            value={titleEn}
            disabled={!canEdit}
            onChange={(e) => { setTitleEn(e.target.value); }}
            className="min-w-64 flex-1 rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
          />
          <select
            value={status}
            disabled={!canEdit}
            onChange={(e) => { setStatus(e.target.value as ProductStatus); }}
            className="rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
          >
            {PRODUCT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          {canEdit && (
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-[#0F5D45] px-4 py-2 text-sm font-medium text-white"
            >
              {saving ? "Saving..." : "Save"}
            </button>
          )}
        </div>
      </form>

      <section className="rounded-xl border border-[#E5E0D8] bg-white p-5">
        <h2 className="text-base font-semibold">Variants & Color Swatches</h2>
        <div className="mt-3 space-y-2">
          {variants.map((v) => (
            <div
              key={v.id}
              className="flex items-center justify-between rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            >
              <div className="flex items-center gap-3">
                {v.optionsJson.color_hex && (
                  <span
                    className="h-4 w-4 rounded-full border border-black/15"
                    style={{ backgroundColor: v.optionsJson.color_hex }}
                  />
                )}
                <span className="font-medium">{v.title}</span>
                <span className="font-mono text-xs text-[#16211D]/60">
                  {v.sku}
                </span>
              </div>
              <div className="text-right text-xs">
                <span className="font-semibold">
                  {formatBdtFromPaisa(v.pricePaisa)}
                </span>{" "}
                · Stock: {v.stockQty}
              </div>
            </div>
          ))}
        </div>

        {canEdit && (
          <form
            onSubmit={(e) => {
              void handleAddVariant(e);
            }}
            className="mt-4 grid gap-2 sm:grid-cols-5"
          >
            <div>
              <label
                htmlFor="variant-sku"
                className="mb-1 block text-xs font-medium text-[#16211D]/70"
              >
                SKU
              </label>
              <input
                id="variant-sku"
                type="text"
                required
                placeholder="SKU"
                value={sku}
                onChange={(e) => { setSku(e.target.value); }}
                className="w-full rounded-lg border border-[#E5E0D8] px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="variant-title"
                className="mb-1 block text-xs font-medium text-[#16211D]/70"
              >
                Variant Title
              </label>
              <input
                id="variant-title"
                type="text"
                required
                placeholder="Variant title"
                value={varTitle}
                onChange={(e) => { setVarTitle(e.target.value); }}
                className="w-full rounded-lg border border-[#E5E0D8] px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="variant-swatch"
                className="mb-1 block text-xs font-medium text-[#16211D]/70"
              >
                Swatch Color
              </label>
              <input
                id="variant-swatch"
                type="color"
                value={colorHex}
                onChange={(e) => { setColorHex(e.target.value); }}
                className="h-9 w-full rounded-lg border border-[#E5E0D8] p-1"
              />
            </div>
            <div>
              <label
                htmlFor="variant-price-bdt"
                className="mb-1 block text-xs font-medium text-[#16211D]/70"
              >
                Price (BDT)
              </label>
              <input
                id="variant-price-bdt"
                type="number"
                min="0"
                required
                placeholder="Price (BDT)"
                value={priceTaka}
                onChange={(e) => { setPriceTaka(e.target.value); }}
                className="w-full rounded-lg border border-[#E5E0D8] px-3 py-1.5 text-sm"
              />
            </div>
            <div className="flex items-end gap-2">
              <div className="w-20">
                <label
                  htmlFor="variant-stock"
                  className="mb-1 block text-xs font-medium text-[#16211D]/70"
                >
                  Stock
                </label>
                <input
                  id="variant-stock"
                  type="number"
                  min="0"
                  required
                  placeholder="Stock"
                  value={stockQty}
                  onChange={(e) => { setStockQty(e.target.value); }}
                  className="w-full rounded-lg border border-[#E5E0D8] px-2 py-1.5 text-sm"
                />
              </div>
              <button
                type="submit"
                className="min-h-[38px] flex-1 rounded-lg bg-[#0F5D45] px-3 py-1.5 text-sm font-medium text-white"
              >
                Add
              </button>
            </div>
          </form>
        )}
      </section>

      <section className="rounded-xl border border-[#E5E0D8] bg-white p-5">
        <h2 className="text-base font-semibold">Product Media</h2>
        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {media.map((m) => (
            <div
              key={m.id}
              className="overflow-hidden rounded-lg border border-[#E5E0D8] bg-[#FAF7F2] p-2"
            >
              <Image
                src={m.publicUrl}
                alt={m.altText || product.titleEn}
                width={240}
                height={240}
                className="h-32 w-full rounded object-cover"
              />
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    void handleDeleteMedia(m.id);
                  }}
                  className="mt-2 w-full text-xs text-red-700 underline"
                >
                  Remove
                </button>
              )}
            </div>
          ))}
        </div>
        {canEdit && (
          <div className="mt-4">
            <MediaUploader
              purpose="product"
              productId={product.id}
              onUploaded={(uploaded) => {
                setMedia((prev) => [
                  ...prev,
                  {
                    id: uploaded.storageKey,
                    storageKey: uploaded.storageKey,
                    publicUrl: uploaded.publicUrl,
                    altText: product.titleEn,
                  },
                ]);
                router.refresh();
              }}
            />
          </div>
        )}
      </section>

      <section className="rounded-xl border border-[#E5E0D8] bg-white p-5">
        <h2 className="text-base font-semibold">Volume Bundles</h2>
        <div className="mt-3 space-y-2">
          {bundles.map((b) => (
            <div
              key={b.id}
              className="rounded-lg border border-[#E5E0D8] px-3 py-2 text-sm"
            >
              Buy {b.minQty}+ →{" "}
              {b.discountType === "fixed_paisa"
                ? `${formatBdtFromPaisa(b.discountValue)} off line total`
                : `${(b.discountValue / 100).toFixed(2)}% off`}
            </div>
          ))}
        </div>
        {canEdit && (
          <form
            onSubmit={(e) => {
              void handleAddBundle(e);
            }}
            className="mt-4 flex flex-wrap items-end gap-3"
          >
            <div>
              <label
                htmlFor="bundle-min-qty"
                className="mb-1 block text-xs font-medium text-[#16211D]/70"
              >
                Min Quantity
              </label>
              <input
                id="bundle-min-qty"
                type="number"
                min="2"
                required
                value={minQty}
                onChange={(e) => { setMinQty(e.target.value); }}
                className="w-24 rounded-lg border border-[#E5E0D8] px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="bundle-discount-type"
                className="mb-1 block text-xs font-medium text-[#16211D]/70"
              >
                Discount Type
              </label>
              <select
                id="bundle-discount-type"
                value={discountType}
                onChange={(e) => { setDiscountType(e.target.value as DiscountType); }}
                className="rounded-lg border border-[#E5E0D8] px-3 py-1.5 text-sm"
              >
                <option value="fixed_paisa">Fixed Amount (Paisa)</option>
                <option value="percent_bps">Percent (Basis Points, 100 = 1%)</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="bundle-discount-value"
                className="mb-1 block text-xs font-medium text-[#16211D]/70"
              >
                Value (Paisa / Bps)
              </label>
              <input
                id="bundle-discount-value"
                type="number"
                min="1"
                required
                value={discountValue}
                onChange={(e) => { setDiscountValue(e.target.value); }}
                className="w-36 rounded-lg border border-[#E5E0D8] px-3 py-1.5 text-sm"
              />
            </div>
            <button
              type="submit"
              className="min-h-[38px] rounded-lg bg-[#0F5D45] px-4 py-1.5 text-sm font-medium text-white"
            >
              Add Bundle Tier
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
