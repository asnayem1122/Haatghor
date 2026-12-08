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

export interface StorageAdapter {
  createPresignedUploadUrl(req: PresignedUploadRequest): Promise<string>;
  headObject(key: string): Promise<HeadObjectResult | null>;
  getObjectRange(
    key: string,
    startByte: number,
    endByte: number,
  ): Promise<Uint8Array>;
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
    );

    if (!response.Body) {
      return new Uint8Array(0);
    }

    return response.Body.transformToByteArray();
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );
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
