import "server-only";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { z } from "zod";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_MEDIA_UPLOAD_BYTES,
  type AllowedImageMimeType,
} from "./magic-bytes";
import { getPublicMediaUrl } from "./public-url";

export interface PresignedUploadRequest {
  key: string;
  contentType: AllowedImageMimeType;
  contentLength: number;
  expiresInSeconds?: number;
}

export interface HeadObjectResult {
  contentLength: number;
  contentType: string | null;
}

export interface PutObjectRequest {
  key: string;
  body: Uint8Array;
  contentType: string;
  cacheControl?: string | undefined;
}

export type GetObjectOptions = number | { maxBytes?: number | undefined };

export class StorageObjectTooLargeError extends Error {
  readonly key: string;
  readonly maxBytes: number;
  readonly actualBytes?: number;

  constructor(key: string, maxBytes: number, actualBytes?: number) {
    super(
      `Storage object "${key}" exceeds max allowed size of ${String(maxBytes)} bytes` +
        (actualBytes !== undefined ? ` (got ${String(actualBytes)} bytes)` : "") +
        ".",
    );
    this.name = "StorageObjectTooLargeError";
    this.key = key;
    this.maxBytes = maxBytes;
    if (actualBytes !== undefined) {
      this.actualBytes = actualBytes;
    }
  }
}

export interface StorageAdapter {
  createPresignedUploadUrl(req: PresignedUploadRequest): Promise<string>;
  headObject(key: string): Promise<HeadObjectResult | null>;
  getObjectRange(
    key: string,
    startByte: number,
    endByte: number,
  ): Promise<Uint8Array>;
  getObject(key: string, options?: GetObjectOptions): Promise<Uint8Array | null>;
  putObject(req: PutObjectRequest): Promise<void>;
  deleteObject(key: string): Promise<void>;
  getPublicUrl(key: string): string;
}

const s3ConfigSchema = z.object({
  endpoint: z.string().url(),
  region: z.string().min(1),
  bucket: z.string().min(1),
  accessKeyId: z.string().min(1),
  secretAccessKey: z.string().min(1),
  forcePathStyle: z.boolean(),
  publicBaseUrl: z.string().url(),
});

export type S3StorageConfig = z.infer<typeof s3ConfigSchema>;

const S3_COMMAND_TIMEOUT_MS = 15_000;

function resolveMaxBytes(options?: GetObjectOptions): number {
  const maxBytes =
    typeof options === "number"
      ? options
      : (options?.maxBytes ?? MAX_MEDIA_UPLOAD_BYTES);
  if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
    throw new RangeError(
      `Invalid maxBytes (${String(maxBytes)}): expected a positive integer.`,
    );
  }
  return maxBytes;
}

export async function readStreamWithByteCap(
  stream: ReadableStream<Uint8Array> | ReadableStream<unknown>,
  key: string,
  maxBytes: number,
): Promise<Uint8Array> {
  const validMaxBytes = resolveMaxBytes(maxBytes);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!(value instanceof Uint8Array)) {
        throw new TypeError("Expected Uint8Array chunk from storage stream.");
      }
      totalBytes += value.byteLength;
      if (totalBytes > validMaxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new StorageObjectTooLargeError(key, validMaxBytes, totalBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

function isS3NotFoundError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const maybeError = error as {
    name?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    maybeError.name === "NotFound" ||
    maybeError.name === "NoSuchKey" ||
    maybeError.$metadata?.httpStatusCode === 404
  );
}

export class S3StorageAdapter implements StorageAdapter {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly publicBaseUrl: string;

  constructor(config: S3StorageConfig) {
    const validated = s3ConfigSchema.parse(config);
    this.bucket = validated.bucket;
    this.publicBaseUrl = validated.publicBaseUrl.replace(/\/+$/, "");
    this.client = new S3Client({
      endpoint: validated.endpoint,
      region: validated.region,
      forcePathStyle: validated.forcePathStyle,
      credentials: {
        accessKeyId: validated.accessKeyId,
        secretAccessKey: validated.secretAccessKey,
      },
    });
  }

  async createPresignedUploadUrl(
    req: PresignedUploadRequest,
  ): Promise<string> {
    if (!ALLOWED_IMAGE_MIME_TYPES.includes(req.contentType)) {
      throw new Error(`Unsupported upload MIME type: ${req.contentType}`);
    }
    if (
      !Number.isInteger(req.contentLength) ||
      req.contentLength <= 0 ||
      req.contentLength > MAX_MEDIA_UPLOAD_BYTES
    ) {
      throw new Error(
        `Invalid upload contentLength: ${String(req.contentLength)}`,
      );
    }

    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: req.key,
      ContentType: req.contentType,
      ContentLength: req.contentLength,
    });

    return getSignedUrl(this.client, command, {
      expiresIn: req.expiresInSeconds ?? 120,
    });
  }

  async headObject(key: string): Promise<HeadObjectResult | null> {
    try {
      const response = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
        { abortSignal: AbortSignal.timeout(S3_COMMAND_TIMEOUT_MS) },
      );
      return {
        contentLength: response.ContentLength ?? 0,
        contentType: response.ContentType ?? null,
      };
    } catch (error: unknown) {
      if (isS3NotFoundError(error)) {
        return null;
      }
      throw error;
    }
  }

  async getObjectRange(
    key: string,
    startByte: number,
    endByte: number,
  ): Promise<Uint8Array> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Range: `bytes=${String(startByte)}-${String(endByte)}`,
      }),
      { abortSignal: AbortSignal.timeout(S3_COMMAND_TIMEOUT_MS) },
    );

    if (!response.Body) {
      return new Uint8Array(0);
    }

    return response.Body.transformToByteArray();
  }

  async getObject(
    key: string,
    options?: GetObjectOptions,
  ): Promise<Uint8Array | null> {
    const maxBytes = resolveMaxBytes(options);

    try {
      const response = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
        { abortSignal: AbortSignal.timeout(S3_COMMAND_TIMEOUT_MS) },
      );

      if (
        typeof response.ContentLength === "number" &&
        response.ContentLength > maxBytes
      ) {
        if (response.Body) {
          await response.Body.transformToWebStream()
            .cancel()
            .catch(() => undefined);
        }
        throw new StorageObjectTooLargeError(
          key,
          maxBytes,
          response.ContentLength,
        );
      }

      if (!response.Body) {
        return new Uint8Array(0);
      }

      const webStream =
        response.Body.transformToWebStream() as ReadableStream<unknown>;
      return await readStreamWithByteCap(webStream, key, maxBytes);
    } catch (error: unknown) {
      if (isS3NotFoundError(error)) {
        return null;
      }
      throw error;
    }
  }

  async putObject(req: PutObjectRequest): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: req.key,
        Body: req.body,
        ContentType: req.contentType,
        ContentLength: req.body.byteLength,
        ...(req.cacheControl !== undefined
          ? { CacheControl: req.cacheControl }
          : {}),
      }),
      { abortSignal: AbortSignal.timeout(S3_COMMAND_TIMEOUT_MS) },
    );
  }

  async deleteObject(key: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
        { abortSignal: AbortSignal.timeout(S3_COMMAND_TIMEOUT_MS) },
      );
    } catch (error: unknown) {
      if (isS3NotFoundError(error)) {
        return;
      }
      throw error;
    }
  }

  getPublicUrl(key: string): string {
    const resolved = getPublicMediaUrl(key, this.publicBaseUrl);
    if (!resolved) {
      throw new Error("Cannot resolve public URL for an empty storage key.");
    }
    return resolved;
  }
}

export function createS3StorageAdapterFromEnv(
  env: Record<string, string | undefined> = process.env,
): S3StorageAdapter {
  const endpoint = env.S3_ENDPOINT;
  const bucket = env.S3_BUCKET;
  const accessKeyId = env.S3_ACCESS_KEY;
  const secretAccessKey = env.S3_SECRET_KEY;

  return new S3StorageAdapter({
    endpoint: endpoint ?? "",
    region: env.S3_REGION ?? "us-east-1",
    bucket: bucket ?? "",
    accessKeyId: accessKeyId ?? "",
    secretAccessKey: secretAccessKey ?? "",
    forcePathStyle: env.S3_FORCE_PATH_STYLE !== "false",
    publicBaseUrl:
      env.S3_PUBLIC_BASE_URL ??
      (endpoint && bucket ? `${endpoint.replace(/\/+$/, "")}/${bucket}` : ""),
  });
}
