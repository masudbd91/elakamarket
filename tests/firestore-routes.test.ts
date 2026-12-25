import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  firestore: null as unknown,
  admin: null as unknown,
  promoteImage: vi.fn(),
  deleteImage: vi.fn(),
  deletePrefix: vi.fn(),
  signedUrl: vi.fn(async (path: string) => `https://signed.example/${path}`),
}));

vi.mock("../server/firebase-admin", () => ({
  getFirebaseAdmin: () => state.admin,
}));
vi.mock("../server/firebase-storage", () => ({
  deleteFirebaseStoragePath: state.deleteImage,
  deleteFirebaseStoragePrefix: state.deletePrefix,
  getFirebaseStorageUrl: state.signedUrl,
  promoteStagedFirebaseImage: state.promoteImage,
  uploadStagedFirebaseImage: vi.fn(),
}));
vi.mock("../server/rate-limit", () => ({ enforceRateLimit: vi.fn() }));

import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";

type Data = Record<string, any>;

class InMemoryFirestore {
  private readonly tables = new Map<string, Map<string, Data>>();

  collection(name: string) {
    let table = this.tables.get(name);
    if (!table) {
      table = new Map();
      this.tables.set(name, table);
    }
    const docs = table;
    const makeRef = (id: string) => {
      const ref = {
        id,
        path: `${name}/${id}`,
        get: async () => this.snapshot(ref, docs.get(id)),
        set: async (data: Data, options?: { merge?: boolean }) => {
          const current = docs.get(id);
          docs.set(id, options?.merge && current ? { ...current, ...data } : { ...data });
        },
        create: async (data: Data) => {
          if (docs.has(id)) throw new Error("already exists");
          docs.set(id, { ...data });
        },
        update: async (data: Data) => {
          const current = docs.get(id);
          if (!current) throw new Error("missing document");
          docs.set(id, { ...current, ...data });
        },
        delete: async () => { docs.delete(id); },
      };
      return ref;
    };
    const buildQuery = (filters: Array<[string, string, unknown]>, max = Infinity) => ({
      where: (field: string, operator: string, value: unknown) =>
        buildQuery([...filters, [field, operator, value]], max),
      limit: (count: number) => buildQuery(filters, count),
      get: async () => {
        const found = [...docs.entries()]
          .filter(([, data]) => filters.every(([field, operator, expected]) => {
            const value = data[field];
            if (operator === "==") return value === expected;
            if (operator === "in") return Array.isArray(expected) && expected.includes(value);
            if (operator === "array-contains") return Array.isArray(value) && value.includes(expected);
            return false;
          }))
          .slice(0, max)
          .map(([id, data]) => this.snapshot(makeRef(id), data));
        return { docs: found, size: found.length, empty: found.length === 0 };
      },
    });
    return {
      doc: makeRef,
      get: () => buildQuery([]).get(),
      where: (field: string, operator: string, value: unknown) =>
        buildQuery([[field, operator, value]]),
    };
  }

  batch() {
    const operations: Array<() => Promise<void>> = [];
    return {
      set: (ref: any, data: Data, options?: { merge?: boolean }) => operations.push(() => ref.set(data, options)),
      create: (ref: any, data: Data) => operations.push(() => ref.create(data)),
      update: (ref: any, data: Data) => operations.push(() => ref.update(data)),
      delete: (ref: any) => operations.push(() => ref.delete()),
      commit: async () => { for (const operation of operations) await operation(); },
    };
  }

  async runTransaction<T>(callback: (transaction: any) => Promise<T>): Promise<T> {
    const operations: Array<() => Promise<void>> = [];
    const transaction = {
      get: async (ref: any) => ref.get(),
      set: (ref: any, data: Data, options?: { merge?: boolean }) => operations.push(() => ref.set(data, options)),
      create: (ref: any, data: Data) => operations.push(() => ref.create(data)),
      update: (ref: any, data: Data) => operations.push(() => ref.update(data)),
      delete: (ref: any) => operations.push(() => ref.delete()),
    };
    const result = await callback(transaction);
    for (const operation of operations) await operation();
    return result;
  }

  private snapshot(ref: any, data: Data | undefined) {
    return {
      ref,
      id: ref.id,
      exists: Boolean(data),
      data: () => data ? { ...data } : undefined,
      get: (field: string) => data?.[field],
    };
  }
}

function account(authUid: string, id: number, publicUserId: string): Data {
  const now = new Date();
  return {
    id,
    authUid,
    phone: `+88017123456${String(id).padStart(2, "0")}`,
    maskedPhone: "+880 17XX-XXX678",
    deviceId: `device_${String(id).padStart(8, "0")}`,
    publicUserId,
    displayName: `User ${id}`,
    avatarColor: "#2C99D6",
    trustScoreTenths: 365,
    primaryNeighborhoodId: 1,
    secondaryNeighborhoodId: null,
    activeScope: "primary",
    firstBadgeUnlocked: false,
    verifiedAt: now,
    createdAt: now,
    updatedAt: now,
  };
}

function createCaller(authUid: string, user: Data, role: "user" | "admin" = "user") {
  return appRouter.createCaller({
    req: {
      headers: { "x-elaka-device-id": user.deviceId },
    } as unknown as TrpcContext["req"],
    res: {} as TrpcContext["res"],
    user: { id: user.id, role } as TrpcContext["user"],
    elakaUser: user as TrpcContext["elakaUser"],
    elakaSessionToken: null,
    firebaseAuthUser: { uid: authUid, phone_number: user.phone } as TrpcContext["firebaseAuthUser"],
  });
}

async function seedNeighborhoods(firestore: InMemoryFirestore) {
  await firestore.collection("neighborhoods").doc("1").create({
    id: 1, slug: "dhanmondi", nameEn: "Dhanmondi", nameBn: "ধানমন্ডি",
    city: "Dhaka", zone: "Dhaka", lat: 23.7465, lng: 90.376, landmark: "Lake",
  });
  await firestore.collection("neighborhoods").doc("2").create({
    id: 2, slug: "kalabagan", nameEn: "Kalabagan", nameBn: "কলাবাগান",
    city: "Dhaka", zone: "Dhaka", lat: 23.7486, lng: 90.3822, landmark: "Market",
  });
}

async function addAccount(firestore: InMemoryFirestore, authUid: string, id: number, publicId: string) {
  const value = account(authUid, id, publicId);
  await firestore.collection("elaka_users").doc(authUid).create(value);
  await firestore.collection("elaka_phone_bindings").doc(`phone-${id}`).set({ authUid });
  await firestore.collection("elaka_device_bindings").doc(`device-${id}`).set({ authUid });
  return value;
}

describe("Firestore-backed Elaka routes", () => {
  beforeEach(async () => {
    const firestore = new InMemoryFirestore();
    state.firestore = firestore;
    state.admin = {
      firestore,
      auth: { deleteUser: vi.fn(async () => undefined) },
      storage: {},
    };
    state.promoteImage.mockReset();
    state.deleteImage.mockReset();
    state.deletePrefix.mockReset();
    state.signedUrl.mockClear();
    await seedNeighborhoods(firestore);
  });

  it("uses verified account context for protected Firestore reads and writes", async () => {
    const firestore = state.firestore as InMemoryFirestore;
    const owner = await addAccount(firestore, "owner-uid", 1, "ELK-000001");
    const caller = createCaller("owner-uid", owner);

    const created = await caller.elaka.listings.create({
      title: "Used bicycle",
      description: "A clean bicycle ready for a nearby neighbor.",
      category: "sports",
      priceBdt: 3000,
      isFree: false,
      isNegotiable: true,
      condition: "good",
      neighborhoodId: 1,
      meetupLandmark: "Dhanmondi Lake Gate",
    });
    expect(created.id).toBeGreaterThan(0);
    const feed = await caller.elaka.listings.feed();
    expect(feed).toHaveLength(1);
    expect(feed[0]?.sellerName).toBe("User 1");
    await expect(appRouter.createCaller({
      req: { headers: {} } as unknown as TrpcContext["req"],
      res: {} as TrpcContext["res"],
      user: null,
      elakaUser: null,
      elakaSessionToken: null,
      firebaseAuthUser: null,
    }).elaka.listings.feed()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("keeps a user connected to at most the primary and one nearby neighborhood", async () => {
    const firestore = state.firestore as InMemoryFirestore;
    const owner = await addAccount(firestore, "owner-uid", 1, "ELK-000001");
    const caller = createCaller("owner-uid", owner);
    const result = await caller.elaka.neighborhoods.update({
      primaryNeighborhoodId: 1,
      secondaryNeighborhoodId: 2,
      activeScope: "both",
      tertiaryNeighborhoodId: 3,
    } as never);
    expect(result.primaryNeighborhoodId).toBe(1);
    expect(result.secondaryNeighborhoodId).toBe(2);
    expect("tertiaryNeighborhoodId" in result).toBe(false);
  });

  it("searches by public user ID without returning phone or device identifiers", async () => {
    const firestore = state.firestore as InMemoryFirestore;
    const owner = await addAccount(firestore, "owner-uid", 1, "ELK-000001");
    await addAccount(firestore, "recipient-uid", 2, "ELK-000002");
    const result = await createCaller("owner-uid", owner).elaka.chats.lookupUser({
      publicUserId: "ELK-000002",
    });
    expect(result?.publicUserId).toBe("ELK-000002");
    expect(result).not.toHaveProperty("phone");
    expect(result).not.toHaveProperty("deviceId");
  });

  it("creates direct chat threads only after recipient acceptance and rejects outsiders", async () => {
    const firestore = state.firestore as InMemoryFirestore;
    const requester = await addAccount(firestore, "requester-uid", 1, "ELK-000001");
    const recipient = await addAccount(firestore, "recipient-uid", 2, "ELK-000002");
    const outsider = await addAccount(firestore, "outsider-uid", 3, "ELK-000003");
    const requesterCaller = createCaller("requester-uid", requester);
    const recipientCaller = createCaller("recipient-uid", recipient);
    const request = await requesterCaller.elaka.chats.sendRequest({
      recipientPublicUserId: "ELK-000002",
      initialMessage: "Hello neighbor",
    });
    expect(request.status).toBe("pending");
    expect((await requesterCaller.elaka.chats.list()).some((thread) => thread.requestId === request.requestId)).toBe(false);

    const response = await recipientCaller.elaka.chats.respondToRequest({
      requestId: request.requestId,
      status: "accepted",
    });
    expect(response.threadId).toBeGreaterThan(0);
    await requesterCaller.elaka.chats.send({
      threadId: response.threadId!,
      imageUrl: "media/users/requester-uid/upload-chat.jpg",
    });
    const thread = await requesterCaller.elaka.chats.messages({ threadId: response.threadId! });
    expect(thread.messages[0]?.body).toBe("Hello neighbor");
    expect(thread.messages[1]?.imageUrl).toMatch(
      new RegExp(`^/api/chat-media/${response.threadId}/\\d+$`),
    );
    await expect(createCaller("outsider-uid", outsider).elaka.chats.messages({
      threadId: response.threadId!,
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("keeps chat requests unavailable after a recipient declines", async () => {
    const firestore = state.firestore as InMemoryFirestore;
    const requester = await addAccount(firestore, "requester-uid", 1, "ELK-000001");
    const recipient = await addAccount(firestore, "recipient-uid", 2, "ELK-000002");
    const request = await createCaller("requester-uid", requester).elaka.chats.sendRequest({
      recipientPublicUserId: "ELK-000002",
    });
    const response = await createCaller("recipient-uid", recipient).elaka.chats.respondToRequest({
      requestId: request.requestId,
      status: "declined",
    });
    expect(response).toEqual({ status: "declined", threadId: null });
    await expect(createCaller("requester-uid", requester).elaka.chats.getDirectThread({
      requestId: request.requestId,
    })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("stores at most one listing image in Firebase Storage and rejects arbitrary URLs", async () => {
    const firestore = state.firestore as InMemoryFirestore;
    const owner = await addAccount(firestore, "owner-uid", 1, "ELK-000001");
    const caller = createCaller("owner-uid", owner);
    const created = await caller.elaka.listings.create({
      title: "Single-image listing",
      description: "A one photo listing with a valid description.",
      category: "home",
      priceBdt: 1200,
      isFree: false,
      isNegotiable: false,
      condition: "good",
      neighborhoodId: 1,
      meetupLandmark: "Dhanmondi Lake Gate",
      imageUrl: "media/users/owner-uid/upload-one.jpg",
    });
    const listing = await firestore.collection("listings").doc(String(created.id)).get();
    expect(listing.get("imageCount")).toBe(1);
    expect(listing.get("imagePath")).toBe(`media/listings/owner-uid/${created.id}/image`);
    expect(state.promoteImage).toHaveBeenCalledOnce();
    const [feedItem] = await caller.elaka.listings.feed();
    expect(feedItem?.imageUrl).toBe(`https://signed.example/media/listings/owner-uid/${created.id}/image`);
    expect(feedItem).not.toHaveProperty("imagePath");
    await expect(caller.elaka.listings.create({
      title: "Invalid image listing",
      description: "An arbitrary URL must never be accepted here.",
      category: "home",
      priceBdt: 1200,
      isFree: false,
      isNegotiable: false,
      condition: "good",
      neighborhoodId: 1,
      meetupLandmark: "Dhanmondi Lake Gate",
      imageUrl: "https://attacker.example/image.jpg",
    })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("deletes the Firebase account and associated listing data", async () => {
    const firestore = state.firestore as InMemoryFirestore;
    const owner = await addAccount(firestore, "owner-uid", 1, "ELK-000001");
    await firestore.collection("listings").doc("1").create({
      id: 1, sellerId: 1, sellerAuthUid: "owner-uid",
      imagePath: "media/listings/owner-uid/1/image",
    });
    await firestore.collection("chat_requests").doc("8").create({
      id: 8, requesterId: 1, recipientId: 2,
    });
    await firestore.collection("chat_request_guards").doc("1_2").create({ requestId: 8 });
    await firestore.collection("chat_request_thread_guards").doc("8").create({ threadId: 3 });
    await firestore.collection("listing_thread_guards").doc("1_1").create({
      listingId: 1, buyerId: 1, threadId: 2,
    });
    const result = await createCaller("owner-uid", owner).elaka.auth.deleteAccount();
    expect(result.deleted).toBe(true);
    expect((await firestore.collection("elaka_users").doc("owner-uid").get()).exists).toBe(false);
    expect((await firestore.collection("listings").doc("1").get()).exists).toBe(false);
    expect(state.deletePrefix).toHaveBeenCalledWith("media/listings/owner-uid/");
    expect((await firestore.collection("chat_request_guards").doc("1_2").get()).exists).toBe(false);
    expect((await firestore.collection("chat_request_thread_guards").doc("8").get()).exists).toBe(false);
    expect((await firestore.collection("listing_thread_guards").doc("1_1").get()).exists).toBe(false);
    expect((state.admin as any).auth.deleteUser).toHaveBeenCalledWith("owner-uid");
  });

  it("writes and moderates reports without exposing private profile fields", async () => {
    const firestore = state.firestore as InMemoryFirestore;
    const reporter = await addAccount(firestore, "reporter-uid", 1, "ELK-000001");
    const target = await addAccount(firestore, "target-uid", 2, "ELK-000002");
    const report = await createCaller("reporter-uid", reporter).elaka.safety.submitReport({
      targetType: "user",
      targetId: target.id,
      reason: "harassment",
    });
    const result = await createCaller("reporter-uid", reporter, "admin").admin.reports.get({
      reportId: report.id,
    });
    expect(result.target).toMatchObject({ id: 2, publicUserId: "ELK-000002" });
    expect(result.target).not.toHaveProperty("phone");
    const updated = await createCaller("reporter-uid", reporter, "admin").admin.reports.updateStatus({
      reportId: report.id,
      status: "reviewing",
    });
    expect(updated).toMatchObject({ status: "reviewing", idempotent: false });
    await expect(createCaller("reporter-uid", reporter, "admin").admin.reports.updateStatus({
      reportId: report.id,
      status: "reviewing",
    })).resolves.toMatchObject({ status: "reviewing", idempotent: true });
  });

  it("returns empty app data for an otherwise empty Firestore database", async () => {
    const firestore = new InMemoryFirestore();
    state.firestore = firestore;
    state.admin = {
      firestore,
      auth: { deleteUser: vi.fn(async () => undefined) },
      storage: {},
    };
    const user = await addAccount(firestore, "owner-uid", 1, "ELK-000001");
    const caller = createCaller("owner-uid", user);
    expect((await caller.elaka.neighborhoods.list()).length).toBeGreaterThanOrEqual(20);
    expect(await caller.elaka.listings.feed()).toEqual([]);
    expect(await caller.elaka.community.feed()).toEqual([]);
    expect(await caller.elaka.places.list()).toEqual([]);
    expect(await caller.elaka.chats.list()).toEqual([]);
  });
});
