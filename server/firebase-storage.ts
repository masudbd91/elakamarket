import crypto from "node:crypto";
import { getFirebaseAdmin } from "./firebase-admin";

export type FirebaseImageContentType = "image/jpeg" | "image/png" | "image/webp";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const SIGNED_URL_TTL_MS = 60 * 60 * 1000;

function extensionFor(contentType: FirebaseImageContentType): string {
  if (contentType === "image/png") return "png";
  if (contentType === "image/webp") return "webp";
  return "jpg";
}

function assertStoragePath(path: string): void {
  if (
    !path ||
    path.startsWith("/") ||
    path.includes("..") ||
    path.includes("\\") ||
    path.includes("?")
  ) {
    throw new Error("Invalid Firebase Storage path.");
  }
}

export async function uploadStagedFirebaseImage(
  authUid: string,
  bytes: Buffer | Uint8Array,
  contentType: FirebaseImageContentType,
  maxBytes = MAX_IMAGE_BYTES,
): Promise<{ storagePath: string; url: string }> {
  if (bytes.byteLength > maxBytes || bytes.byteLength > MAX_IMAGE_BYTES) {
    throw new Error("Compressed image exceeds the allowed size.");
  }
  const storagePath = `media/users/${authUid}/upload-${crypto.randomUUID()}.${extensionFor(contentType)}`;
  const { storage } = getFirebaseAdmin();
  const file = storage.bucket().file(storagePath);
  await file.save(Buffer.from(bytes), {
    resumable: false,
    metadata: {
      contentType,
      cacheControl: "private,max-age=0,no-transform",
    },
  });
  return { storagePath, url: await getFirebaseStorageUrl(storagePath) };
}

export async function promoteStagedFirebaseImage(
  authUid: string,
  stagedPath: string,
  finalPath: string,
): Promise<void> {
  const stagedPrefix = `media/users/${authUid}/upload-`;
  if (!stagedPath.startsWith(stagedPrefix)) {
    throw new Error("Image upload does not belong to this account.");
  }
  if (!/^media\/(listings|community|chat)\//.test(finalPath)) {
    throw new Error("Invalid Firebase media destination.");
  }
  assertStoragePath(stagedPath);
  assertStoragePath(finalPath);

  const bucket = getFirebaseAdmin().storage.bucket();
  await bucket.file(stagedPath).copy(bucket.file(finalPath));
  await bucket.file(stagedPath).delete({ ignoreNotFound: true });
}

export async function getFirebaseStorageUrl(storagePath: string): Promise<string> {
  assertStoragePath(storagePath);
  const [url] = await getFirebaseAdmin()
    .storage
    .bucket()
    .file(storagePath)
    .getSignedUrl({
      action: "read",
      expires: Date.now() + SIGNED_URL_TTL_MS,
    });
  return url;
}

export async function deleteFirebaseStoragePath(storagePath: string): Promise<void> {
  assertStoragePath(storagePath);
  await getFirebaseAdmin()
    .storage
    .bucket()
    .file(storagePath)
    .delete({ ignoreNotFound: true });
}

export async function deleteFirebaseStoragePrefix(prefix: string): Promise<void> {
  assertStoragePath(prefix);
  await getFirebaseAdmin().storage.bucket().deleteFiles({
    prefix,
    force: true,
  });
}
