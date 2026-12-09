import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  readStreamWithByteCap,
  S3StorageAdapter,
  StorageObjectTooLargeError,
} from "@haatghor/storage";

interface StoredEntry {
  body: Buffer;
  contentType: string;
  cacheControl: string | undefined;
}

describe("Gate 6 @haatghor/storage object operations & byte-cap enforcement", () => {
  let baseUrl = "";
  let server: ReturnType<typeof createServer>;
  let adapter: S3StorageAdapter;
  const bucketName = "haatghor-media";
  const store = new Map<string, StoredEntry>();

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
      const prefix = `/${bucketName}/`;
      const key = urlPath.startsWith(prefix)
        ? decodeURIComponent(urlPath.slice(prefix.length))
        : "";

      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        if (!key) {
          res.writeHead(404);
          res.end();
          return;
        }

        if (req.method === "PUT") {
          store.set(key, {
            body,
            contentType:
              typeof req.headers["content-type"] === "string"
                ? req.headers["content-type"]
                : "application/octet-stream",
            cacheControl:
              typeof req.headers["cache-control"] === "string"
                ? req.headers["cache-control"]
                : undefined,
          });
          res.writeHead(200);
          res.end();
          return;
        }

        if (req.method === "GET") {
          const entry = store.get(key);
          if (!entry) {
            res.writeHead(404, { "Content-Type": "application/xml" });
            res.end(
              "<Error><Code>NoSuchKey</Code><Message>Not found</Message></Error>",
            );
            return;
          }
          res.writeHead(200, {
            "Content-Type": entry.contentType,
            "Content-Length": String(entry.body.byteLength),
          });
          res.end(entry.body);
          return;
        }

        if (req.method === "DELETE") {
          const existed = store.delete(key);
          if (!existed) {
            res.writeHead(404, { "Content-Type": "application/xml" });
            res.end(
              "<Error><Code>NoSuchKey</Code><Message>Not found</Message></Error>",
            );
            return;
          }
          res.writeHead(204);
          res.end();
          return;
        }

        res.writeHead(405);
        res.end();
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        resolve();
      });
    });
    const addr = server.address();
    if (!addr || typeof addr === "string") {
      throw new Error("Failed to bind S3 loopback stub server.");
    }
    baseUrl = `http://127.0.0.1:${String(addr.port)}`;

    adapter = new S3StorageAdapter({
      endpoint: baseUrl,
      region: "us-east-1",
      bucket: bucketName,
      accessKeyId: "test-access",
      secretAccessKey: "test-secret",
      forcePathStyle: true,
      publicBaseUrl: `${baseUrl}/${bucketName}`,
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  });

  it("enforces maxBytes on readStreamWithByteCap and populates StorageObjectTooLargeError", async () => {
    const streamOk = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.enqueue(new Uint8Array([4, 5]));
        controller.close();
      },
    });
    const merged = await readStreamWithByteCap(streamOk, "test/ok.webp", 5);
    expect(Array.from(merged)).toEqual([1, 2, 3, 4, 5]);

    const streamTooLarge = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3, 4]));
        controller.enqueue(new Uint8Array([5, 6]));
        controller.close();
      },
    });
    await expect(
      readStreamWithByteCap(streamTooLarge, "test/huge.jpg", 5),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof StorageObjectTooLargeError &&
        err.key === "test/huge.jpg" &&
        err.maxBytes === 5 &&
        err.actualBytes === 6,
    );
  });

  it("supports putObject with Cache-Control, getObject with maxBytes/null on 404, and idempotent deleteObject", async () => {
    const key =
      "tenants/0193b5a1-7c22-7f01-9abc-1234567890ef/products/0193b5a1-7c22-7f01-9abc-000000000001.webp";
    const payload = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x01, 0x02, 0x03]);

    await adapter.putObject({
      key,
      body: payload,
      contentType: "image/webp",
      cacheControl: "public, max-age=31536000, immutable",
    });

    expect(store.get(key)?.cacheControl).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(store.get(key)?.contentType).toBe("image/webp");

    const downloaded = await adapter.getObject(key, { maxBytes: 1024 });
    expect(downloaded).not.toBeNull();
    expect(Array.from(downloaded ?? [])).toEqual(Array.from(payload));

    await expect(adapter.getObject(key, { maxBytes: 4 })).rejects.toBeInstanceOf(
      StorageObjectTooLargeError,
    );

    const missing = await adapter.getObject("tenants/missing/products/none.jpg", {
      maxBytes: 1024,
    });
    expect(missing).toBeNull();

    await adapter.deleteObject(key);
    expect(store.has(key)).toBe(false);

    // Deleting a missing key is idempotent (no error thrown)
    await expect(adapter.deleteObject(key)).resolves.toBeUndefined();
  });
});
