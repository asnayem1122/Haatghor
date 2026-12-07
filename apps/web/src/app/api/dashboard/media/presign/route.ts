import type { NextRequest } from "next/server";
import { mediaPresignSchema } from "@haatghor/shared";
import {
  buildTenantStorageKey,
  createS3StorageAdapterFromEnv,
} from "@haatghor/storage";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

export async function POST(request: NextRequest) {
  try {
    const session = await requireMerchantSession(["owner", "manager"], {
      isMutation: true,
    });
    const input = mediaPresignSchema.parse(await parseJsonBody(request));
    const storageKey = buildTenantStorageKey(
      session.tenantId,
      input.purpose,
      input.mimeType,
    );

    const storage = createS3StorageAdapterFromEnv();
    const uploadUrl = await storage.createPresignedUploadUrl({
      key: storageKey,
      contentType: input.mimeType,
      contentLength: input.byteSize,
      expiresInSeconds: 120,
    });

    return noStoreJson({
      uploadUrl,
      storageKey,
      publicUrl: storage.getPublicUrl(storageKey),
      expiresInSeconds: 120,
    });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}
