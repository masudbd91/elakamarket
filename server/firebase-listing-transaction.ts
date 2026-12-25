import crypto from "node:crypto";
import { getFirebaseAdmin } from "./firebase-admin";

export {
  deleteFirebaseStoragePath,
  deleteFirebaseStoragePrefix,
  getFirebaseStorageUrl,
  promoteStagedFirebaseImage,
  uploadStagedFirebaseImage,
} from "./firebase-storage";
export type { FirebaseImageContentType } from "./firebase-storage";

type ListingInput = {
  sellerId: number;
  neighborhoodId: number;
  title: string;
  description: string;
  category: string;
  priceBdt: number;
  isFree: boolean;
  isNegotiable: boolean;
  condition: "like_new" | "good" | "fair";
  meetupLandmark: string;
};

type ImageInput = {
  bytes: Buffer | Uint8Array;
  contentType: "image/jpeg" | "image/png" | "image/webp";
};

function imagePath(authUid: string, listingId: string, suffix = crypto.randomUUID()) {
  return `media/listings/${authUid}/${listingId}/image-${suffix}`;
}

function assertImage(image: ImageInput | undefined) {
  if (!image) return;
  if (image.bytes.byteLength > 5 * 1024 * 1024) {
    throw new Error("Listing image must be 5 MB or smaller.");
  }
}

/**
 * Creates the Firestore listing document and its optional single image.
 *
 * The Storage upload happens before the Firestore transaction because Storage
 * is not part of a Firestore transaction. If the transaction fails, the newly
 * uploaded object is deleted. The listing stores one scalar `imagePath`, not
 * an array, so there is no multi-image state to reconcile.
 */
export async function createFirebaseListingWithOneImage(
  authUid: string,
  input: ListingInput,
  image?: ImageInput,
) {
  assertImage(image);
  const { firestore, storage } = getFirebaseAdmin();
  const userRef = firestore.collection("elaka_users").doc(authUid);
  const listingRef = firestore.collection("listings").doc();
  const uploadedPath = image ? imagePath(authUid, listingRef.id) : null;
  const bucket = storage.bucket();

  if (image && uploadedPath) {
    await bucket.file(uploadedPath).save(Buffer.from(image.bytes), {
      resumable: false,
      metadata: {
        contentType: image.contentType,
        cacheControl: "public,max-age=31536000,immutable",
      },
    });
  }

  try {
    await firestore.runTransaction(async (transaction) => {
      const userSnapshot = await transaction.get(userRef);
      if (!userSnapshot.exists) throw new Error("Elaka user does not exist.");
      const user = userSnapshot.data()!;
      if (user.id !== input.sellerId) throw new Error("Seller identity mismatch.");
      if (
        user.primaryNeighborhoodId !== input.neighborhoodId &&
        user.secondaryNeighborhoodId !== input.neighborhoodId
      ) {
        throw new Error("Listing neighborhood is outside the user scope.");
      }

      transaction.create(listingRef, {
        ...input,
        id: listingRef.id,
        sellerAuthUid: authUid,
        imagePath: uploadedPath,
        imageCount: uploadedPath ? 1 : 0,
        status: "available",
        viewsCount: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    });
  } catch (error) {
    if (uploadedPath) await bucket.file(uploadedPath).delete({ ignoreNotFound: true });
    throw error;
  }

  return { listingId: listingRef.id, imagePath: uploadedPath };
}

/**
 * Replaces the one listing image without exposing a window where the listing
 * points at two images. The old object is deleted only after the Firestore
 * pointer has committed; a failed cleanup leaves an unreachable orphan that
 * can be removed by a scheduled garbage-collection job.
 */
export async function replaceFirebaseListingImage(
  authUid: string,
  listingId: string,
  image: ImageInput,
) {
  assertImage(image);
  const { firestore, storage } = getFirebaseAdmin();
  const listingRef = firestore.collection("listings").doc(listingId);
  const nextPath = imagePath(authUid, listingId);
  const bucket = storage.bucket();

  await bucket.file(nextPath).save(Buffer.from(image.bytes), {
    resumable: false,
    metadata: {
      contentType: image.contentType,
      cacheControl: "public,max-age=31536000,immutable",
    },
  });

  let previousPath: string | null = null;
  try {
    await firestore.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(listingRef);
      if (!snapshot.exists) throw new Error("Listing does not exist.");
      const listing = snapshot.data()!;
      const userSnapshot = await transaction.get(
        firestore.collection("elaka_users").doc(authUid),
      );
      if (!userSnapshot.exists || userSnapshot.data()!.id !== listing.sellerId) {
        throw new Error("Only the listing seller can replace this image.");
      }
      previousPath = typeof listing.imagePath === "string" ? listing.imagePath : null;
      transaction.update(listingRef, {
        imagePath: nextPath,
        imageCount: 1,
        updatedAt: new Date(),
      });
    });
  } catch (error) {
    await bucket.file(nextPath).delete({ ignoreNotFound: true });
    throw error;
  }

  if (previousPath && previousPath !== nextPath) {
    await bucket.file(previousPath).delete({ ignoreNotFound: true });
  }
  return { listingId, imagePath: nextPath };
}
