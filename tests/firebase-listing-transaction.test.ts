import { beforeEach, describe, expect, it, vi } from "vitest";

const { getFirebaseAdmin } = vi.hoisted(() => ({
  getFirebaseAdmin: vi.fn(),
}));
vi.mock("../server/firebase-admin", () => ({ getFirebaseAdmin }));

import {
  createFirebaseListingWithOneImage,
  replaceFirebaseListingImage,
} from "../server/firebase-listing-transaction";

function listingInput() {
  return {
    sellerId: 42,
    neighborhoodId: 7,
    title: "Used bicycle",
    description: "Good condition bicycle",
    category: "vehicles",
    priceBdt: 8500,
    isFree: false,
    isNegotiable: true,
    condition: "good" as const,
    meetupLandmark: "Dhanmondi Lake",
  };
}

function makeFirebaseMock(options?: {
  transactionError?: Error;
  listingSnapshot?: Record<string, unknown>;
  userSnapshot?: Record<string, unknown>;
}) {
  const save = vi.fn().mockResolvedValue(undefined);
  const remove = vi.fn().mockResolvedValue(undefined);
  const file = vi.fn(() => ({ save, delete: remove }));
  const bucket = vi.fn(() => ({ file }));

  const listingRef = { id: "listing-1", path: "listings/listing-1" };
  const userRef = { id: "auth-user-1", path: "elaka_users/auth-user-1" };
  const collection = vi.fn((name: string) => ({
    doc: vi.fn((id?: string) =>
      name === "listings"
        ? { ...listingRef, id: id ?? listingRef.id, path: `listings/${id ?? listingRef.id}` }
        : { ...userRef, id: id ?? userRef.id, path: `elaka_users/${id ?? userRef.id}` },
    ),
  }));

  const transaction = {
    get: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  };
  const firestore = {
    collection,
    runTransaction: vi.fn(async (callback: (tx: typeof transaction) => Promise<void>) => {
      if (options?.transactionError) throw options.transactionError;
      await callback(transaction);
    }),
  };

  transaction.get.mockImplementation(async (ref: { path: string }) => {
    if (ref.path.startsWith("elaka_users/")) {
      return {
        exists: true,
        data: () => options?.userSnapshot ?? {
          id: 42,
          primaryNeighborhoodId: 7,
          secondaryNeighborhoodId: 8,
        },
      };
    }
    return {
      exists: Boolean(options?.listingSnapshot),
      data: () => options?.listingSnapshot,
    };
  });

  getFirebaseAdmin.mockReturnValue({ firestore, storage: { bucket } });
  return { firestore, transaction, bucket, file, save, remove };
}

describe("Firebase one-image listing transaction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates one scalar imagePath and imageCount=1", async () => {
    const mock = makeFirebaseMock();

    const result = await createFirebaseListingWithOneImage(
      "auth-user-1",
      listingInput(),
      { bytes: Buffer.from("compressed-image"), contentType: "image/jpeg" },
    );

    expect(result.listingId).toBe("listing-1");
    expect(result.imagePath).toMatch(/^media\/listings\/auth-user-1\/listing-1\/image-/);
    expect(mock.save).toHaveBeenCalledOnce();
    expect(mock.transaction.create).toHaveBeenCalledOnce();
    const createdData = mock.transaction.create.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(createdData.imageCount).toBe(1);
    expect(createdData.imagePath).toBe(result.imagePath);
    expect(createdData.sellerId).toBe(42);
    expect(mock.remove).not.toHaveBeenCalled();
  });

  it("deletes the uploaded object when the Firestore transaction fails", async () => {
    const mock = makeFirebaseMock({ transactionError: new Error("transaction rejected") });

    await expect(
      createFirebaseListingWithOneImage(
        "auth-user-1",
        listingInput(),
        { bytes: Buffer.from("compressed-image"), contentType: "image/webp" },
      ),
    ).rejects.toThrow("transaction rejected");

    expect(mock.save).toHaveBeenCalledOnce();
    expect(mock.remove).toHaveBeenCalledWith({ ignoreNotFound: true });
  });

  it("replaces the pointer first and deletes the old object afterward", async () => {
    const mock = makeFirebaseMock({
      listingSnapshot: {
        sellerId: 42,
        imagePath: "media/listings/auth-user-1/listing-1/image-old",
      },
    });

    const result = await replaceFirebaseListingImage(
      "auth-user-1",
      "listing-1",
      { bytes: Buffer.from("new-image"), contentType: "image/png" },
    );

    expect(result.imagePath).toMatch(/^media\/listings\/auth-user-1\/listing-1\/image-/);
    expect(mock.transaction.update).toHaveBeenCalledOnce();
    expect(mock.transaction.update.mock.calls[0]?.[1]).toMatchObject({
      imagePath: result.imagePath,
      imageCount: 1,
    });
    expect(mock.remove).toHaveBeenCalledWith({ ignoreNotFound: true });
  });

  it("rejects images above the hard safety limit before contacting Firebase", async () => {
    makeFirebaseMock();
    const oversized = Buffer.alloc(5 * 1024 * 1024 + 1);

    await expect(
      createFirebaseListingWithOneImage(
        "auth-user-1",
        listingInput(),
        { bytes: oversized, contentType: "image/jpeg" },
      ),
    ).rejects.toThrow("5 MB or smaller");
    expect(getFirebaseAdmin).not.toHaveBeenCalled();
  });
});
