import crypto from "node:crypto";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { ENV } from "./_core/env";

function getStorageConfig() {
  if (!ENV.storageBucket || !ENV.storageAccessKeyId || !ENV.storageSecretAccessKey) {
    throw new Error(
      "Object storage is not configured. Set STORAGE_BUCKET, STORAGE_ACCESS_KEY_ID, and STORAGE_SECRET_ACCESS_KEY.",
    );
  }
  return {
    bucket: ENV.storageBucket,
    region: ENV.storageRegion,
    endpoint: ENV.storageEndpoint || undefined,
    publicBaseUrl: ENV.storagePublicBaseUrl.replace(/\/+$/, ""),
  };
}

function getClient() {
  const config = getStorageConfig();
  return {
    config,
    client: new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      forcePathStyle: ENV.storageForcePathStyle,
      credentials: {
        accessKeyId: ENV.storageAccessKeyId,
        secretAccessKey: ENV.storageSecretAccessKey,
      },
    }),
  };
}

function normalizeKey(relKey: string): string {
  return relKey.replace(/^\/+/, "");
}

function appendHashSuffix(relKey: string): string {
  const hash = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const lastDot = relKey.lastIndexOf(".");
  if (lastDot === -1) return `${relKey}_${hash}`;
  return `${relKey.slice(0, lastDot)}_${hash}${relKey.slice(lastDot)}`;
}

function pathForKey(key: string): string {
  const config = getStorageConfig();
  return config.publicBaseUrl ? `${config.publicBaseUrl}/${key}` : `/media/${key}`;
}

/** Accept only media paths belonging to this Elaka user. */
export function getOwnedElakaMediaKey(
  value: string | null | undefined,
  userId: number,
): string | null {
  if (!value || !Number.isInteger(userId) || userId <= 0) return null;
  let pathname = value;
  try {
    pathname = new URL(value, "http://localhost").pathname;
  } catch {
    // Keep relative paths as-is.
  }
  const match = pathname.match(
    new RegExp(`^/media/(public/elaka/user_${userId}_[A-Za-z0-9._-]+)$`),
  );
  return match?.[1] ?? null;
}

export async function storagePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream",
): Promise<{ key: string; url: string }> {
  const { config, client } = getClient();
  const key = appendHashSuffix(normalizeKey(relKey));
  const body = typeof data === "string" ? Buffer.from(data) : Buffer.from(data);

  await client.send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      CacheControl: "public, max-age=31536000, immutable",
    }),
  );

  return { key, url: pathForKey(key) };
}

export async function storageGet(relKey: string): Promise<{ key: string; url: string }> {
  const key = normalizeKey(relKey);
  return { key, url: pathForKey(key) };
}

export async function storageGetSignedUrl(relKey: string): Promise<string> {
  const { config, client } = getClient();
  return getSignedUrl(
    client,
    new GetObjectCommand({ Bucket: config.bucket, Key: normalizeKey(relKey) }),
    { expiresIn: 900 },
  );
}

export async function storageDelete(relKey: string): Promise<boolean> {
  const { config, client } = getClient();
  await client.send(
    new DeleteObjectCommand({ Bucket: config.bucket, Key: normalizeKey(relKey) }),
  );
  return true;
}
