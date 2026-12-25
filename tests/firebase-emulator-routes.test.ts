import { createHash } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "../server/_core/context";

const projectId = "demo-elaka-security";
const emulatorAvailable = Boolean(
  process.env.FIRESTORE_EMULATOR_HOST &&
  process.env.FIREBASE_AUTH_EMULATOR_HOST &&
  process.env.FIREBASE_STORAGE_EMULATOR_HOST,
);
process.env.FIREBASE_PROJECT_ID = projectId;
process.env.FIREBASE_STORAGE_BUCKET = `${projectId}.firebasestorage.app`;

vi.mock("../server/rate-limit", () => ({ enforceRateLimit: vi.fn() }));

const [{ getFirebaseAdmin }, { appRouter }] = await Promise.all([
  import("../server/firebase-admin"),
  import("../server/routers"),
]);

function hashIndex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function makeProfile(uid: string, id: number, publicUserId: string, phone: string, deviceId: string) {
  const now = new Date();
  return {
    id,
    authUid: uid,
    phone,
    maskedPhone: "+880 17XX-XXX000",
    deviceId,
    publicUserId,
    displayName: `User ${id}`,
    avatarColor: "#2C99D6",
    trustScoreTenths: 365,
    primaryNeighborhoodId: 1,
    secondaryNeighborhoodId: null,
    activeScope: "primary" as const,
    firstBadgeUnlocked: false,
    verifiedAt: now,
    createdAt: now,
    updatedAt: now,
  };
}

function caller(uid: string, user: ReturnType<typeof makeProfile>) {
  return appRouter.createCaller({
    req: {
      headers: { "x-elaka-device-id": user.deviceId },
    } as unknown as TrpcContext["req"],
    res: {} as TrpcContext["res"],
    user: {
      id: user.id,
      openId: `elaka:${user.publicUserId}`,
      name: user.displayName,
      role: "user",
    } as TrpcContext["user"],
    elakaUser: user as unknown as TrpcContext["elakaUser"],
    elakaSessionToken: null,
    firebaseAuthUser: { uid, phone_number: user.phone } as TrpcContext["firebaseAuthUser"],
  });
}

async function seedProfile(
  uid: string,
  id: number,
  publicUserId: string,
  phone: string,
  deviceId: string,
) {
  const user = makeProfile(uid, id, publicUserId, phone, deviceId);
  await getFirebaseAdmin().firestore.collection("elaka_users").doc(uid).set(user);
  return user;
}

async function getEmulatorIdToken(uid: string): Promise<string> {
  const admin = getFirebaseAdmin();
  const customToken = await admin.auth.createCustomToken(uid);
  const response = await fetch(
    "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: customToken, returnSecureToken: true }),
    },
  );
  if (!response.ok) throw new Error("Could not obtain an Emulator ID token.");
  const result = await response.json() as { idToken: string };
  return result.idToken;
}

beforeAll(async () => {
  if (!emulatorAvailable) return;
  const admin = getFirebaseAdmin();
  await admin.auth.listUsers(1);
});

beforeEach(async () => {
  if (!emulatorAvailable) return;
  const admin = getFirebaseAdmin();
  const collections = await admin.firestore.listCollections();
  await Promise.all(collections.map((collection) => admin.firestore.recursiveDelete(collection)));
  const users = await admin.auth.listUsers(1000);
  await Promise.all(users.users.map((user) => admin.auth.deleteUser(user.uid)));
});

describe.skipIf(!emulatorAvailable)("Firebase Emulator active route integration", () => {
  it("creates, accepts, and declines chat requests; search hides phone numbers", async () => {
    const requester = await seedProfile(
      "requester",
      101,
      "ELK-000101",
      "+8801712345101",
      "device_requester_01",
    );
    const recipient = await seedProfile(
      "recipient",
      102,
      "ELK-000102",
      "+8801712345102",
      "device_recipient_02",
    );
    const requesterApi = caller("requester", requester);
    const recipientApi = caller("recipient", recipient);

    const searchResult = await requesterApi.elaka.chats.lookupUser({
      publicUserId: recipient.publicUserId,
    });
    expect(searchResult?.publicUserId).toBe(recipient.publicUserId);
    expect(searchResult).not.toHaveProperty("phone");

    const acceptedRequest = await requesterApi.elaka.chats.sendRequest({
      recipientPublicUserId: recipient.publicUserId,
      initialMessage: "Hello neighbor",
    });
    expect(acceptedRequest.status).toBe("pending");
    const accepted = await recipientApi.elaka.chats.respondToRequest({
      requestId: acceptedRequest.requestId,
      status: "accepted",
    });
    expect(accepted).toMatchObject({ status: "accepted" });
    expect(accepted.threadId).toBeGreaterThan(0);
    await expect(requesterApi.elaka.chats.messages({
      threadId: accepted.threadId!,
    })).resolves.toMatchObject({
      messages: [expect.objectContaining({ body: "Hello neighbor" })],
    });

    const declinedRequest = await requesterApi.elaka.chats.sendRequest({
      recipientPublicUserId: recipient.publicUserId,
    });
    const declined = await recipientApi.elaka.chats.respondToRequest({
      requestId: declinedRequest.requestId,
      status: "declined",
    });
    expect(declined).toEqual({ status: "declined", threadId: null });
    await expect(requesterApi.elaka.chats.getDirectThread({
      requestId: declinedRequest.requestId,
    })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("keeps listing chat unavailable until the seller accepts its request", async () => {
    const admin = getFirebaseAdmin();
    const buyer = await seedProfile(
      "listing-buyer",
      401,
      "ELK-000401",
      "+8801712345401",
      "device_listing_buyer_01",
    );
    const seller = await seedProfile(
      "listing-seller",
      402,
      "ELK-000402",
      "+8801712345402",
      "device_listing_seller_02",
    );
    const listingId = 901;
    await admin.firestore.collection("listings").doc(String(listingId)).set({
      id: listingId,
      sellerId: seller.id,
      sellerAuthUid: seller.authUid,
      neighborhoodId: 1,
      title: "Used bicycle",
      description: "A neighborhood bicycle in good condition.",
      category: "sports",
      priceBdt: 3000,
      isFree: false,
      isNegotiable: true,
      condition: "good",
      status: "available",
      imagePath: null,
      imageCount: 0,
      meetupLandmark: "Community gate",
      viewsCount: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const buyerApi = caller("listing-buyer", buyer);
    const sellerApi = caller("listing-seller", seller);
    const pending = await buyerApi.elaka.chats.startOrGet({ listingId });
    expect(pending).toMatchObject({ status: "pending", threadId: null });
    const pendingAgain = await buyerApi.elaka.chats.startOrGet({ listingId });
    expect(pendingAgain.requestId).toBe(pending.requestId);
    expect((await buyerApi.elaka.chats.list())).toHaveLength(0);
    await expect(buyerApi.elaka.chats.getDirectThread({
      requestId: pending.requestId,
    })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await admin.firestore.collection("chat_threads")
      .where("requestId", "==", pending.requestId).get()).toMatchObject({ empty: true });

    const requests = await sellerApi.elaka.chats.listRequests({
      direction: "incoming",
      status: "pending",
    });
    expect(requests[0]).toMatchObject({
      id: pending.requestId,
      listingId,
      listingTitle: "Used bicycle",
    });

    const accepted = await sellerApi.elaka.chats.respondToRequest({
      requestId: pending.requestId,
      status: "accepted",
    });
    expect(accepted.threadId).toBeGreaterThan(0);
    await expect(buyerApi.elaka.chats.messages({
      threadId: accepted.threadId!,
    })).resolves.toMatchObject({
      thread: { listingId, listingTitle: "Used bicycle" },
    });
    expect((await buyerApi.elaka.chats.list())[0]?.requestId).toBe(pending.requestId);
  });

  it("serves chat media only to authenticated participants on the bound device", async () => {
    const admin = getFirebaseAdmin();
    const buyerUid = "media-buyer";
    const sellerUid = "media-seller";
    const outsiderUid = "media-outsider";
    await Promise.all([
      admin.auth.createUser({ uid: buyerUid, phoneNumber: "+8801712345301" }),
      admin.auth.createUser({ uid: sellerUid, phoneNumber: "+8801712345302" }),
      admin.auth.createUser({ uid: outsiderUid, phoneNumber: "+8801712345303" }),
    ]);
    const buyer = await seedProfile(
      buyerUid, 301, "ELK-000301", "+8801712345301", "device_media_buyer_01",
    );
    const seller = await seedProfile(
      sellerUid, 302, "ELK-000302", "+8801712345302", "device_media_seller_02",
    );
    await seedProfile(
      outsiderUid, 303, "ELK-000303", "+8801712345303", "device_media_outsider_03",
    );

    const threadId = 701;
    const messageId = 801;
    const requestId = 702;
    const storagePath = `media/chat/${threadId}/${sellerUid}/${messageId}.jpg`;
    const imageBytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    await admin.firestore.collection("chat_requests").doc(String(requestId)).set({
      id: requestId,
      requesterId: buyer.id,
      requesterAuthUid: buyerUid,
      recipientId: seller.id,
      recipientAuthUid: sellerUid,
      listingId: null,
      status: "accepted",
      initialMessage: null,
    });
    await admin.firestore.collection("chat_threads").doc(String(threadId)).set({
      id: threadId,
      requestId,
      buyerId: buyer.id,
      buyerAuthUid: buyerUid,
      sellerId: seller.id,
      sellerAuthUid: sellerUid,
      memberAuthUids: [buyerUid, sellerUid],
    });
    await admin.firestore.collection("chat_messages").doc(String(messageId)).set({
      id: messageId,
      threadId,
      senderId: seller.id,
      senderAuthUid: sellerUid,
      imageUrl: storagePath,
    });
    await admin.storage.bucket().file(storagePath).save(imageBytes, {
      metadata: { contentType: "image/jpeg" },
    });

    const { createApp } = await import("../server/_core/index");
    const server = createApp().listen(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test HTTP server did not start.");
    const url = `http://127.0.0.1:${address.port}/api/chat-media/${threadId}/${messageId}`;
    try {
      const missingAuth = await fetch(url);
      expect(missingAuth.status).toBe(401);

      const buyerToken = await getEmulatorIdToken(buyerUid);
      const authorized = await fetch(url, {
        headers: {
          "x-firebase-id-token": buyerToken,
          "x-elaka-device-id": buyer.deviceId,
        },
      });
      expect(authorized.status).toBe(200);
      expect(authorized.headers.get("cache-control")).toBe("private, no-store");
      expect(Buffer.from(await authorized.arrayBuffer())).toEqual(imageBytes);

      const outsiderToken = await getEmulatorIdToken(outsiderUid);
      const unauthorized = await fetch(url, {
        headers: {
          "x-firebase-id-token": outsiderToken,
          "x-elaka-device-id": "device_media_outsider_03",
        },
      });
      expect(unauthorized.status).toBe(403);

      const wrongDevice = await fetch(url, {
        headers: {
          "x-firebase-id-token": buyerToken,
          "x-elaka-device-id": "device_media_wrong_01",
        },
      });
      expect(wrongDevice.status).toBe(403);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    }
  });

  it("deletes the authenticated account, related records, Auth identity, and Storage media", async () => {
    const admin = getFirebaseAdmin();
    const uid = "delete-me";
    const phone = "+8801712345201";
    const deviceId = "device_delete_me_01";
    await admin.auth.createUser({ uid, phoneNumber: phone });
    const user = await seedProfile(uid, 201, "ELK-000201", phone, deviceId);
    const firestore = admin.firestore;
    await firestore.collection("neighborhoods").doc("1").set({
      id: 1, slug: "dhanmondi", nameEn: "Dhanmondi", nameBn: "ধানমন্ডি",
      city: "Dhaka", zone: "Dhaka", lat: 23.7465, lng: 90.376, landmark: "Lake",
    });
    await firestore.collection("elaka_phone_bindings").doc(hashIndex(phone)).set({ authUid: uid });
    await firestore.collection("elaka_device_bindings").doc(hashIndex(deviceId)).set({ authUid: uid });
    await firestore.collection("listings").doc("1").set({
      id: 1,
      sellerId: user.id,
      sellerAuthUid: uid,
      imagePath: `media/listings/${uid}/1/image`,
      imageCount: 1,
    });
    const file = admin.storage.bucket().file(`media/listings/${uid}/1/image`);
    await file.save(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), {
      metadata: { contentType: "image/jpeg" },
    });

    const result = await caller(uid, user).elaka.auth.deleteAccount();
    expect(result.deleted).toBe(true);
    await expect(firestore.collection("elaka_users").doc(uid).get())
      .resolves.toMatchObject({ exists: false });
    await expect(firestore.collection("listings").doc("1").get())
      .resolves.toMatchObject({ exists: false });
    await expect(file.exists()).resolves.toEqual([false]);
    await expect(admin.auth.getUser(uid)).rejects.toMatchObject({ code: "auth/user-not-found" });
  });
});
