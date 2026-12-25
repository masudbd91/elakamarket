import { beforeEach, describe, expect, it, vi } from "vitest";

const firebaseState = vi.hoisted(() => ({ firestore: null as unknown }));

vi.mock("../server/firebase-admin", () => ({
  getFirebaseAdmin: () => ({ firestore: firebaseState.firestore }),
}));
vi.mock("../server/rate-limit", () => ({ enforceRateLimit: vi.fn() }));

import { appRouter } from "../server/routers";
import type { TrpcContext } from "../server/_core/context";

type Stored = Record<string, unknown>;

class MemoryFirestore {
  private readonly collections = new Map<string, Map<string, Stored>>();

  collection(name: string) {
    let rows = this.collections.get(name);
    if (!rows) {
      rows = new Map();
      this.collections.set(name, rows);
    }
    const collectionRows = rows;
    const makeRef = (id: string) => {
      const ref = {
        id,
        path: `${name}/${id}`,
        ref: undefined as unknown,
        get: async () => this.snapshot(collectionRows.get(id)),
        set: async (data: Stored, options?: { merge?: boolean }) => {
          const current = collectionRows.get(id);
          collectionRows.set(id, options?.merge && current ? { ...current, ...data } : { ...data });
        },
        create: async (data: Stored) => {
          if (collectionRows.has(id)) throw new Error("already exists");
          collectionRows.set(id, { ...data });
        },
        update: async (data: Stored) => {
          const current = collectionRows.get(id);
          if (!current) throw new Error("missing document");
          collectionRows.set(id, { ...current, ...data });
        },
        delete: async () => { collectionRows.delete(id); },
      };
      ref.ref = ref;
      return ref;
    };
    const makeQuerySnapshot = (entries: Array<[string, Stored]>) => ({
      docs: entries.map(([id, value]) => ({
        id,
        ref: makeRef(id),
        data: () => ({ ...value }),
        get: (field: string) => value[field],
        exists: true,
      })),
      empty: entries.length === 0,
    });
    return {
      doc: makeRef,
      get: async () => makeQuerySnapshot([...collectionRows.entries()]),
      where: (field: string, operation: string, expected: unknown) => ({
        get: async () => makeQuerySnapshot([...collectionRows.entries()].filter(([, value]) =>
          operation === "==" && value[field] === expected,
        )),
      }),
    };
  }

  batch() {
    const writes: Array<() => Promise<void>> = [];
    return {
      set: (ref: { set: (data: Stored, options?: { merge?: boolean }) => Promise<void> }, data: Stored, options?: { merge?: boolean }) => {
        writes.push(() => ref.set(data, options));
      },
      delete: (ref: { delete: () => Promise<void> }) => {
        writes.push(() => ref.delete());
      },
      commit: async () => { for (const write of writes) await write(); },
    };
  }

  async runTransaction<T>(callback: (transaction: {
    get: (ref: { id: string; path: string; get: () => Promise<unknown> }) => Promise<any>;
    set: (ref: { set: (data: Stored, options?: { merge?: boolean }) => Promise<void> }, data: Stored, options?: { merge?: boolean }) => void;
    create: (ref: { create: (data: Stored) => Promise<void> }, data: Stored) => void;
    update: (ref: { update: (data: Stored) => Promise<void> }, data: Stored) => void;
    delete: (ref: { delete: () => Promise<void> }) => void;
  }) => Promise<T>): Promise<T> {
    const writes: Array<() => Promise<void>> = [];
    const transaction = {
      get: async (ref: { get: () => Promise<unknown> }) => ref.get(),
      set: (ref: { set: (data: Stored, options?: { merge?: boolean }) => Promise<void> }, data: Stored, options?: { merge?: boolean }) => {
        writes.push(() => ref.set(data, options));
      },
      create: (ref: { create: (data: Stored) => Promise<void> }, data: Stored) => {
        writes.push(() => ref.create(data));
      },
      update: (ref: { update: (data: Stored) => Promise<void> }, data: Stored) => {
        writes.push(() => ref.update(data));
      },
      delete: (ref: { delete: () => Promise<void> }) => {
        writes.push(() => ref.delete());
      },
    };
    const result = await callback(transaction);
    for (const write of writes) await write();
    return result;
  }

  private snapshot(value: Stored | undefined) {
    return {
      exists: Boolean(value),
      data: () => value ? { ...value } : undefined,
      get: (field: string) => value?.[field],
    };
  }
}

function createCaller(
  firebaseAuthUser: TrpcContext["firebaseAuthUser"],
  deviceId = "device_12345678",
) {
  return appRouter.createCaller({
    req: { headers: { "x-elaka-device-id": deviceId } } as unknown as TrpcContext["req"],
    res: {} as TrpcContext["res"],
    user: null,
    elakaUser: null,
    elakaSessionToken: null,
    firebaseAuthUser,
  });
}

describe("Firebase-authenticated Firestore onboarding", () => {
  beforeEach(() => {
    firebaseState.firestore = new MemoryFirestore();
  });

  it("rejects a missing verified Firebase identity", async () => {
    await expect(
      createCaller(null).elaka.auth.checkFirebasePhoneBinding({
        deviceId: "device_12345678",
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("creates a first-time Firebase-authenticated account with a numeric Elaka ID", async () => {
    const caller = createCaller({
      uid: "verified-firebase-uid",
      phone_number: "+8801712345678",
    } as TrpcContext["firebaseAuthUser"]);

    const result = await caller.elaka.auth.completeFirebaseOnboarding({
      deviceId: "device_12345678",
      displayName: "First User",
      primaryNeighborhoodId: 1,
      secondaryNeighborhoodId: 2,
    });

    expect(result.user.id).toBeGreaterThan(0);
    expect(result.user.publicUserId).toMatch(/^ELK-\d{6}$/);
    expect(result.user.phone).toBe("+8801712345678");
    expect(result.user.displayName).toBe("First User");
    expect(result.user.secondaryNeighborhoodId).toBe(2);
    expect(result.user.deviceId).toBe("device_12345678");
  });

  it("rejects phone reuse by a different Firebase identity", async () => {
    const first = createCaller({
      uid: "first-firebase-uid",
      phone_number: "+8801712345678",
    } as TrpcContext["firebaseAuthUser"]);
    await first.elaka.auth.completeFirebaseOnboarding({
      deviceId: "device_12345678",
      displayName: "First User",
      primaryNeighborhoodId: 1,
    });

    const second = createCaller({
      uid: "second-firebase-uid",
      phone_number: "+8801712345678",
    } as TrpcContext["firebaseAuthUser"], "device_abcdefgh");
    await expect(second.elaka.auth.completeFirebaseOnboarding({
      deviceId: "device_abcdefgh",
      displayName: "Second User",
      primaryNeighborhoodId: 1,
    })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("rejects a second phone on one device and requires explicit transfer", async () => {
    const first = createCaller({
      uid: "first-firebase-uid",
      phone_number: "+8801712345678",
    } as TrpcContext["firebaseAuthUser"]);
    const created = await first.elaka.auth.completeFirebaseOnboarding({
      deviceId: "device_12345678",
      displayName: "First User",
      primaryNeighborhoodId: 1,
    });

    const secondPhone = createCaller({
      uid: "second-firebase-uid",
      phone_number: "+8801812345678",
    } as TrpcContext["firebaseAuthUser"]);
    await expect(secondPhone.elaka.auth.completeFirebaseOnboarding({
      deviceId: "device_12345678",
      displayName: "Second User",
      primaryNeighborhoodId: 1,
    })).rejects.toMatchObject({ code: "CONFLICT" });

    const firestore = firebaseState.firestore as MemoryFirestore;
    await firestore.collection("elaka_sessions").doc("legacy-session").create({
      userId: created.user.id,
      deviceId: "device_12345678",
    });
    const nextDevice = createCaller({
      uid: "first-firebase-uid",
      phone_number: "+8801712345678",
    } as TrpcContext["firebaseAuthUser"], "device_abcdefgh");
    await expect(nextDevice.elaka.auth.completeFirebaseOnboarding({
      deviceId: "device_abcdefgh",
    })).rejects.toMatchObject({ code: "CONFLICT" });
    const transferred = await nextDevice.elaka.auth.completeFirebaseOnboarding({
      deviceId: "device_abcdefgh",
      allowDeviceTransfer: true,
    });
    expect(transferred.user.id).toBe(created.user.id);
    expect(transferred.user.deviceId).toBe("device_abcdefgh");
    expect((await firestore.collection("elaka_sessions").doc("legacy-session").get()).exists).toBe(false);
  });

  it("requires the request device header to match the onboarding device", async () => {
    const caller = createCaller({
      uid: "verified-firebase-uid",
      phone_number: "+8801712345678",
    } as TrpcContext["firebaseAuthUser"]);
    await expect(caller.elaka.auth.completeFirebaseOnboarding({
      deviceId: "device_other0000",
      displayName: "First User",
      primaryNeighborhoodId: 1,
    })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
