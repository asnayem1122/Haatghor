/**
 * Resolves a public media URL from an S3 storage key using only
 * `S3_PUBLIC_BASE_URL` (no S3Client instantiation or write-credential checks).
 * Returns `null` when `key` or `publicBaseUrl` is absent/empty.
 */
export function getPublicMediaUrl(
  key: string | null,
  publicBaseUrl?: string,
): string | null {
  if (!key) {
    return null;
  }
  const cleanKey = key.trim().replace(/^\/+/, "");
  if (!cleanKey) {
    return null;
  }

  const rawBase = (
    publicBaseUrl ??
    process.env.S3_PUBLIC_BASE_URL ??
    ""
  ).trim();
  if (!rawBase) {
    return null;
  }

  const cleanBase = rawBase.replace(/\/+$/, "");
  return `${cleanBase}/${cleanKey}`;
}
