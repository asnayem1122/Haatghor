import "server-only";

export {
  createS3StorageAdapterFromEnv,
  S3StorageAdapter,
  type HeadObjectResult,
  type PresignedUploadRequest,
  type S3StorageConfig,
  type StorageAdapter,
} from "./adapter";
export {
  ALLOWED_IMAGE_MIME_TYPES,
  buildTenantStorageKey,
  detectImageMimeFromMagicBytes,
  isValidTenantStorageKey,
  MAGIC_BYTE_PROBE_END,
  MAX_MEDIA_UPLOAD_BYTES,
  verifyImageMagicBytes,
  type AllowedImageMimeType,
  type MediaPurpose,
} from "./magic-bytes";
export { getPublicMediaUrl } from "./public-url";
