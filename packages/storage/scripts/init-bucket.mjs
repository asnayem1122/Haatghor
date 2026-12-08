import {
  CreateBucketCommand,
  HeadBucketCommand,
  PutBucketCorsCommand,
  PutBucketPolicyCommand,
  S3Client,
} from "@aws-sdk/client-s3";

function isBucketAlreadyExistsError(error) {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  return (
    error.name === "BucketAlreadyOwnedByYou" ||
    error.name === "BucketAlreadyExists"
  );
}

function isNotImplementedError(error) {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  return (
    error.name === "NotImplemented" ||
    error.$metadata?.httpStatusCode === 501
  );
}

const endpoint = process.env.S3_ENDPOINT ?? "http://localhost:9000";
const region = process.env.S3_REGION ?? "us-east-1";
const bucket = process.env.S3_BUCKET ?? "haatghor-media";
const accessKeyId = process.env.S3_ACCESS_KEY ?? "haatghor_minio";
const secretAccessKey =
  process.env.S3_SECRET_KEY ?? "haatghor_minio_dev_secret";

const client = new S3Client({
  endpoint,
  region,
  forcePathStyle: true,
  credentials: { accessKeyId, secretAccessKey },
});

try {
  await client.send(new HeadBucketCommand({ Bucket: bucket }));
} catch {
  try {
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
  } catch (createErr) {
    if (!isBucketAlreadyExistsError(createErr)) {
      throw createErr;
    }
  }
}

await client.send(
  new PutBucketPolicyCommand({
    Bucket: bucket,
    Policy: JSON.stringify({
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Principal: "*",
          Action: ["s3:GetObject"],
          Resource: [`arn:aws:s3:::${bucket}/*`],
        },
      ],
    }),
  }),
);

try {
  await client.send(
    new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedOrigins: ["http://app.localhost:3000"],
            AllowedMethods: ["GET", "PUT", "HEAD"],
            AllowedHeaders: ["*"],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    }),
  );
} catch (corsErr) {
  if (isNotImplementedError(corsErr)) {
    process.stdout.write(
      `Notice: S3 PutBucketCors returned NotImplemented at ${endpoint}; relying on MINIO_API_CORS_ALLOW_ORIGIN.\n`,
    );
  } else {
    throw corsErr;
  }
}

process.stdout.write(`Initialized S3/MinIO bucket "${bucket}" at ${endpoint}\n`);
