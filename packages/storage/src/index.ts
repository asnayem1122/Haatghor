import "server-only";

export {
  createS3StorageAdapterFromEnv,
  readStreamWithByteCap,
  S3StorageAdapter,
  StorageObjectTooLargeError,
  type GetObjectOptions,
  type HeadObjectResult,
  type PresignedUploadRequest,
  type PutObjectRequest,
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
