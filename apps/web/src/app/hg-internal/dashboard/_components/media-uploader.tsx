"use client";

import { useState, type ChangeEvent, type DragEvent } from "react";

interface MediaUploaderProps {
  purpose: "product" | "logo";
  productId?: string;
  disabled?: boolean;
  onUploaded: (result: { storageKey: string; publicUrl: string }) => void;
}

const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
]);

export function MediaUploader({
  purpose,
  productId,
  disabled,
  onUploaded,
}: MediaUploaderProps) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function processFile(file: File) {
    setError(null);
    if (!ALLOWED_TYPES.has(file.type)) {
      setError("Only JPEG, PNG, WebP, or AVIF images are allowed.");
      return;
    }
    if (file.size <= 0 || file.size > 5 * 1024 * 1024) {
      setError("File size must be between 1 byte and 5 MB.");
      return;
    }

    setUploading(true);
    try {
      const presignRes = await fetch("/api/dashboard/media/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purpose,
          mimeType: file.type,
          byteSize: file.size,
        }),
      });
      const presignData = (await presignRes.json()) as {
        uploadUrl?: string;
        storageKey?: string;
        publicUrl?: string;
        error?: string;
      };

      if (!presignRes.ok || !presignData.uploadUrl || !presignData.storageKey) {
        throw new Error(presignData.error ?? "Failed to request upload URL.");
      }

      const putRes = await fetch(presignData.uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": file.type,
        },
        body: file,
      });
      if (!putRes.ok) {
        throw new Error("Direct storage upload failed.");
      }

      const confirmPayload =
        purpose === "product"
          ? {
              purpose: "product",
              storageKey: presignData.storageKey,
              expectedMime: file.type,
              productId,
            }
          : {
              purpose: "logo",
              storageKey: presignData.storageKey,
              expectedMime: file.type,
            };

      const confirmRes = await fetch("/api/dashboard/media/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(confirmPayload),
      });
      const confirmData = (await confirmRes.json()) as {
        publicUrl?: string;
        error?: string;
      };
      if (!confirmRes.ok) {
        throw new Error(confirmData.error ?? "Media verification failed.");
      }

      onUploaded({
        storageKey: presignData.storageKey,
        publicUrl: confirmData.publicUrl ?? presignData.publicUrl ?? "",
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) {
      void processFile(file);
    }
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    if (disabled || uploading) {
      return;
    }
    const file = event.dataTransfer.files[0];
    if (file) {
      void processFile(file);
    }
  }

  return (
    <div className="space-y-2">
      <label
        onDragOver={(e) => { e.preventDefault(); }}
        onDrop={handleDrop}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-[#D6CFC2] bg-[#FAF7F2] px-4 py-6 text-center transition hover:border-[#0F5D45] ${
          disabled || uploading ? "pointer-events-none opacity-60" : ""
        }`}
      >
        <svg
          className="mb-2 h-6 w-6 text-[#0F5D45]"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.75}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"
          />
        </svg>
        <span className="text-sm font-medium text-[#16211D]">
          {uploading
            ? "Uploading & verifying image..."
            : "Drop image here or click to browse"}
        </span>
        <span className="mt-1 text-xs text-[#16211D]/60">
          JPEG, PNG, WebP, or AVIF up to 5 MB
        </span>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif"
          disabled={disabled || uploading}
          onChange={handleInputChange}
          className="hidden"
        />
      </label>
      {error && <p className="text-xs font-medium text-red-700">{error}</p>}
    </div>
  );
}
