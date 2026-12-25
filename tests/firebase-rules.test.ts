import { readFile } from "node:fs/promises";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  deleteDoc,
  doc,
  getDoc,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import {
  getBytes,
  ref,
  uploadBytes,
} from "firebase/storage";

const projectId = "demo-elaka-security";
const emulatorAvailable = Boolean(
  process.env.FIRESTORE_EMULATOR_HOST &&
  process.env.FIREBASE_AUTH_EMULATOR_HOST &&
  process.env.FIREBASE_STORAGE_EMULATOR_HOST,
);
let environment: RulesTestEnvironment;

const alice = {
  authUid: "alice",
  id: 100,
  phone: "+8801712345001",
  deviceId: "device_alice_0001",
  primaryNeighborhoodId: 1,
  secondaryNeighborhoodId: null,
  activeScope: "primary",
  displayName: "Alice",
};
const bob = {
  authUid: "bob",
  id: 200,
  phone: "+8801712345002",
  deviceId: "device_bob_00002",
  primaryNeighborhoodId: 1,
  secondaryNeighborhoodId: null,
  activeScope: "primary",
  displayName: "Bob",
};
const outsider = {
  authUid: "outsider",
  id: 300,
  phone: "+8801712345003",
  deviceId: "device_outsider_03",
  primaryNeighborhoodId: 3,
  secondaryNeighborhoodId: null,
  activeScope: "primary",
  displayName: "Outsider",
};

function listing(
  id: number,
  owner: typeof alice | typeof bob,
  imagePath: string | null = null,
) {
  return {
    id,
    sellerId: owner.id,
    sellerAuthUid: owner.authUid,
    neighborhoodId: owner.primaryNeighborhoodId,
    title: "Test listing",
    description: "A neighborhood listing.",
    category: "home",
    priceBdt: 1000,
    isFree: false,
    isNegotiable: false,
    condition: "good",
    status: "available",
    imagePath,
    imageCount: imagePath ? 1 : 0,
    meetupLandmark: "Community gate",
    viewsCount: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function post(id: number, owner: typeof alice | typeof bob, imageUrl: string | null = null) {
  return {
    id,
    authorId: owner.id,
    authorAuthUid: owner.authUid,
    neighborhoodId: owner.primaryNeighborhoodId,
    topic: "community",
    title: "Test community post",
    body: "A community post with enough text.",
    imageUrl,
    imageCount: imageUrl ? 1 : 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function thread(requestId: number | null = 500) {
  return {
    id: 600,
    listingId: null,
    requestId,
    buyerId: alice.id,
    sellerId: bob.id,
    buyerAuthUid: alice.authUid,
    sellerAuthUid: bob.authUid,
    memberAuthUids: [alice.authUid, bob.authUid],
    lastMessageText: "",
    lastMessageAt: new Date(),
    createdAt: new Date(),
  };
}

async function seedData(): Promise<void> {
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await Promise.all([
      setDoc(doc(db, "elaka_users/alice"), alice),
      setDoc(doc(db, "elaka_users/bob"), bob),
      setDoc(doc(db, "elaka_users/outsider"), outsider),
      setDoc(doc(db, "neighborhoods/1"), { id: 1, nameEn: "One" }),
      setDoc(doc(db, "neighborhoods/2"), { id: 2, nameEn: "Two" }),
      setDoc(doc(db, "neighborhoods/3"), { id: 3, nameEn: "Three" }),
      setDoc(doc(db, "listings/10"), listing(10, bob, "media/listings/bob/10/image")),
      setDoc(doc(db, "community_posts/30"), post(30, bob, "media/community/bob/30/image")),
      setDoc(doc(db, "chat_requests/500"), {
        id: 500,
        requesterId: alice.id,
        requesterAuthUid: alice.authUid,
        recipientId: bob.id,
        recipientAuthUid: bob.authUid,
        listingId: null,
        status: "accepted",
        initialMessage: "Hello",
      }),
      setDoc(doc(db, "chat_requests/501"), {
        id: 501,
        requesterId: alice.id,
        requesterAuthUid: alice.authUid,
        recipientId: bob.id,
        recipientAuthUid: bob.authUid,
        listingId: null,
        status: "declined",
        initialMessage: null,
      }),
      setDoc(doc(db, "chat_requests/502"), {
        id: 502,
        requesterId: alice.id,
        requesterAuthUid: alice.authUid,
        recipientId: bob.id,
        recipientAuthUid: bob.authUid,
        listingId: 10,
        status: "pending",
        initialMessage: null,
      }),
      setDoc(doc(db, "chat_threads/600"), thread()),
      setDoc(doc(db, "chat_threads/604"), {
        ...thread(502),
        id: 604,
        listingId: 10,
      }),
      setDoc(doc(db, "chat_messages/700"), {
        id: 700,
        threadId: 600,
        senderId: bob.id,
        senderAuthUid: bob.authUid,
        body: "Hello",
        imageUrl: null,
        isRead: false,
        createdAt: new Date(),
      }),
      setDoc(doc(db, "user_reports/800"), {
        id: 800,
        reporterId: alice.id,
        reporterAuthUid: alice.authUid,
        targetType: "user",
        targetId: bob.id,
        reason: "harassment",
        details: null,
        status: "open",
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    ]);
    const storage = context.storage();
    await Promise.all([
      uploadBytes(ref(storage, "media/listings/bob/10/image"), new Uint8Array([1, 2, 3]), {
        contentType: "image/jpeg",
      }),
      uploadBytes(ref(storage, "media/community/bob/30/image"), new Uint8Array([1, 2, 3]), {
        contentType: "image/jpeg",
      }),
      uploadBytes(ref(storage, "media/chat/600/bob/1.jpg"), new Uint8Array([1, 2, 3]), {
        contentType: "image/jpeg",
      }),
      uploadBytes(ref(storage, "media/chat/604/bob/2.jpg"), new Uint8Array([1, 2, 3]), {
        contentType: "image/jpeg",
      }),
    ]);
  });
}

beforeAll(async () => {
  if (!emulatorAvailable) return;
  environment = await initializeTestEnvironment({
    projectId,
    firestore: {
      host: "127.0.0.1",
      port: 8080,
      rules: await readFile(new URL("../firestore.rules", import.meta.url), "utf8"),
    },
    storage: {
      host: "127.0.0.1",
      port: 9199,
      rules: await readFile(new URL("../storage.rules", import.meta.url), "utf8"),
    },
  });
});

beforeEach(async () => {
  if (!emulatorAvailable) return;
  await environment.clearFirestore();
  await environment.clearStorage();
  await seedData();
});

afterAll(async () => {
  if (environment) await environment.cleanup();
});

describe.skipIf(!emulatorAvailable)("Firebase Emulator security rules", () => {
  it("rejects unauthenticated Firestore and Storage access", async () => {
    const db = environment.unauthenticatedContext().firestore();
    const storage = environment.unauthenticatedContext().storage();
    await assertFails(getDoc(doc(db, "neighborhoods/1")));
    await assertFails(setDoc(doc(db, "community_posts/99"), post(99, alice)));
    await assertFails(getBytes(ref(storage, "media/chat/600/bob/1.jpg")));
  });

  it("restricts profile reads to the owner and validates two neighborhoods", async () => {
    const owner = environment.authenticatedContext("alice").firestore();
    const other = environment.authenticatedContext("bob").firestore();
    await assertSucceeds(getDoc(doc(owner, "elaka_users/alice")));
    await assertFails(getDoc(doc(other, "elaka_users/alice")));
    await assertSucceeds(updateDoc(doc(owner, "elaka_users/alice"), {
      secondaryNeighborhoodId: 2,
      activeScope: "both",
    }));
    await assertFails(updateDoc(doc(owner, "elaka_users/alice"), {
      tertiaryNeighborhoodId: 3,
    }));
    await assertFails(updateDoc(doc(owner, "elaka_users/alice"), {
      authUid: "bob",
    }));
    await assertFails(updateDoc(doc(owner, "elaka_users/alice"), {
      phone: "+8801812345678",
    }));
    await assertFails(updateDoc(doc(owner, "elaka_users/alice"), {
      primaryNeighborhoodId: 1,
      secondaryNeighborhoodId: 1,
      activeScope: "both",
    }));
  });

  it("enforces listing ownership, path binding, and one-image maximum", async () => {
    const owner = environment.authenticatedContext("alice").firestore();
    const other = environment.authenticatedContext("bob").firestore();
    const valid = listing(11, alice, "media/listings/alice/11/image");
    await assertSucceeds(setDoc(doc(owner, "listings/11"), valid));
    await assertFails(setDoc(doc(owner, "listings/12"), {
      ...listing(12, alice, "media/listings/alice/12/image"),
      imageCount: 2,
    }));
    await assertFails(setDoc(doc(owner, "listings/13"), {
      ...listing(13, alice, "media/listings/bob/13/image"),
    }));
    await assertFails(setDoc(doc(other, "listings/14"), listing(14, alice)));
    await assertFails(updateDoc(doc(owner, "listings/10"), { title: "Hijacked" }));
    await assertFails(updateDoc(doc(owner, "listings/11"), { sellerAuthUid: "bob" }));
    await assertFails(updateDoc(doc(owner, "listings/11"), { imagePath: null, imageCount: 0 }));
  });

  it("enforces community post ownership and immutable identity/image binding", async () => {
    const owner = environment.authenticatedContext("alice").firestore();
    const other = environment.authenticatedContext("bob").firestore();
    await assertSucceeds(setDoc(
      doc(owner, "community_posts/31"),
      post(31, alice, "media/community/alice/31/image"),
    ));
    await assertFails(setDoc(doc(other, "community_posts/32"), post(32, alice)));
    await assertFails(updateDoc(doc(owner, "community_posts/31"), { authorAuthUid: "bob" }));
    await assertFails(updateDoc(doc(owner, "community_posts/31"), { imageCount: 0, imageUrl: null }));
  });

  it("keeps request creation, acceptance, and decline server-authoritative", async () => {
    const requester = environment.authenticatedContext("alice").firestore();
    const recipient = environment.authenticatedContext("bob").firestore();
    await assertFails(setDoc(doc(requester, "chat_requests/502"), {
      id: 502,
      requesterId: alice.id,
      requesterAuthUid: alice.authUid,
      recipientId: bob.id,
      recipientAuthUid: bob.authUid,
      status: "pending",
      initialMessage: "Hello",
    }));
    await assertFails(updateDoc(doc(recipient, "chat_requests/500"), { status: "accepted" }));
    await assertFails(updateDoc(doc(recipient, "chat_requests/501"), { status: "declined" }));
    await assertSucceeds(setDoc(doc(requester, "chat_threads/601"), {
      ...thread(500),
      id: 601,
    }));
    await assertFails(setDoc(doc(requester, "chat_threads/602"), {
      ...thread(501),
      id: 602,
    }));
    await assertFails(setDoc(doc(requester, "chat_threads/603"), {
      ...thread(null),
      id: 603,
      listingId: 10,
    }));
    await assertFails(updateDoc(doc(requester, "chat_threads/600"), {
      buyerId: bob.id,
    }));
    await assertFails(updateDoc(doc(requester, "chat_threads/600"), {
      listingId: 10,
    }));
    await assertFails(updateDoc(doc(requester, "chat_threads/600"), {
      requestId: 501,
    }));
    await assertFails(updateDoc(doc(requester, "chat_threads/600"), {
      memberAuthUids: ["alice", "outsider"],
    }));
    await assertSucceeds(updateDoc(doc(requester, "chat_threads/600"), {
      lastMessageText: "A permitted display update",
    }));
  });

  it("limits chat documents and private chat media to thread participants", async () => {
    const participant = environment.authenticatedContext("alice").firestore();
    const otherParticipant = environment.authenticatedContext("bob").firestore();
    const outsiderDb = environment.authenticatedContext("outsider").firestore();
    const outsiderStorage = environment.authenticatedContext("outsider").storage();
    const participantStorage = environment.authenticatedContext("alice").storage();

    await assertSucceeds(getDoc(doc(participant, "chat_threads/600")));
    await assertSucceeds(getDoc(doc(otherParticipant, "chat_messages/700")));
    await assertFails(getDoc(doc(outsiderDb, "chat_threads/600")));
    await assertFails(getDoc(doc(outsiderDb, "chat_messages/700")));
    await assertSucceeds(getBytes(ref(participantStorage, "media/chat/600/bob/1.jpg")));
    await assertFails(getBytes(ref(outsiderStorage, "media/chat/600/bob/1.jpg")));
    await assertFails(getBytes(ref(participantStorage, "media/chat/604/bob/2.jpg")));
    await assertFails(uploadBytes(
      ref(participantStorage, "media/chat/600/bob/2.jpg"),
      new Uint8Array([1, 2, 3]),
      { contentType: "image/jpeg" },
    ));
  });

  it("limits listing and community media to visible owned resources", async () => {
    const listingOwner = environment.authenticatedContext("bob").storage();
    const postOwner = environment.authenticatedContext("bob").storage();
    const neighborStorage = environment.authenticatedContext("alice").storage();
    const outsiderStorage = environment.authenticatedContext("outsider").storage();
    await assertSucceeds(uploadBytes(
      ref(listingOwner, "media/listings/bob/10/image"),
      new Uint8Array([1, 2, 3]),
      { contentType: "image/jpeg" },
    ));
    await assertSucceeds(uploadBytes(
      ref(postOwner, "media/community/bob/30/image"),
      new Uint8Array([1, 2, 3]),
      { contentType: "image/webp" },
    ));
    await assertSucceeds(getBytes(ref(neighborStorage, "media/listings/bob/10/image")));
    await assertFails(getBytes(ref(outsiderStorage, "media/listings/bob/10/image")));
    await assertSucceeds(getBytes(ref(neighborStorage, "media/community/bob/30/image")));
    await assertFails(getBytes(ref(outsiderStorage, "media/community/bob/30/image")));
    await assertFails(getBytes(ref(outsiderStorage, "media/users/alice/upload-secret.jpg")));
  });

  it("restricts reports and moderation status to admins", async () => {
    const reporter = environment.authenticatedContext("alice").firestore();
    const admin = environment.authenticatedContext("moderator", { admin: true }).firestore();
    await assertSucceeds(setDoc(doc(reporter, "user_reports/801"), {
      id: 801,
      reporterId: alice.id,
      reporterAuthUid: alice.authUid,
      targetType: "user",
      targetId: bob.id,
      reason: "harassment",
      details: null,
      status: "open",
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(reporter, "user_reports/802"), {
      id: 802,
      reporterId: bob.id,
      reporterAuthUid: alice.authUid,
      targetType: "user",
      targetId: bob.id,
      reason: "harassment",
      details: null,
      status: "resolved",
      createdAt: new Date(),
      updatedAt: new Date(),
    }));
    await assertFails(updateDoc(doc(reporter, "user_reports/801"), { status: "resolved" }));
    await assertFails(getDoc(doc(reporter, "user_reports/800")));
    await assertSucceeds(getDoc(doc(admin, "user_reports/800")));
    await assertSucceeds(updateDoc(doc(admin, "user_reports/800"), { status: "reviewing" }));
    await assertFails(getDoc(doc(reporter, "moderation_audit_logs/report-1")));
    await assertSucceeds(setDoc(doc(admin, "moderation_audit_logs/report-1"), { action: "review" }));
  });

  it("keeps account-wide deletion server-only", async () => {
    const owner = environment.authenticatedContext("alice").firestore();
    const admin = environment.authenticatedContext("moderator", { admin: true }).firestore();
    await assertFails(deleteDoc(doc(owner, "elaka_users/alice")));
    await assertFails(deleteDoc(doc(owner, "elaka_phone_bindings/phone-hash")));
    await assertSucceeds(deleteDoc(doc(admin, "elaka_users/alice")));
    expect((await getDoc(doc(admin, "elaka_users/alice"))).exists()).toBe(false);
    await environment.withSecurityRulesDisabled(async (context) => {
      await deleteDoc(doc(context.firestore(), "listings/10"));
    });
  });
});
