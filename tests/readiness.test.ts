import { afterEach, describe, expect, it, vi } from "vitest";

const getFirebaseAdmin = vi.hoisted(() => vi.fn());

vi.mock("../server/firebase-admin", () => ({ getFirebaseAdmin }));

import { checkReadiness } from "../server/readiness";

const originalProjectId = process.env.FIREBASE_PROJECT_ID;
const originalBucket = process.env.FIREBASE_STORAGE_BUCKET;

afterEach(() => {
  vi.restoreAllMocks();
  if (originalProjectId === undefined) Reflect.deleteProperty(process.env, "FIREBASE_PROJECT_ID");
  else process.env.FIREBASE_PROJECT_ID = originalProjectId;
  if (originalBucket === undefined) Reflect.deleteProperty(process.env, "FIREBASE_STORAGE_BUCKET");
  else process.env.FIREBASE_STORAGE_BUCKET = originalBucket;
  getFirebaseAdmin.mockReset();
});

describe("Firebase readiness checks", () => {
  it("fails closed when required Firebase configuration is missing", async () => {
    delete process.env.FIREBASE_PROJECT_ID;
    delete process.env.FIREBASE_STORAGE_BUCKET;

    await expect(checkReadiness()).resolves.toEqual({
      ready: false,
      firebase: "not_configured",
    });
    expect(getFirebaseAdmin).not.toHaveBeenCalled();
  });

  it("reports unavailable Firebase without exposing credentials", async () => {
    process.env.FIREBASE_PROJECT_ID = "test-project";
    process.env.FIREBASE_STORAGE_BUCKET = "test-bucket";
    getFirebaseAdmin.mockImplementation(() => {
      throw new Error("credential-secret");
    });

    const result = await checkReadiness();
    expect(result).toEqual({ ready: false, firebase: "unavailable" });
    expect(JSON.stringify(result)).not.toContain("credential-secret");
  });

  it("probes Firestore and Storage before reporting ready", async () => {
    process.env.FIREBASE_PROJECT_ID = "test-project";
    process.env.FIREBASE_STORAGE_BUCKET = "test-bucket";
    const listCollections = vi.fn().mockResolvedValue([]);
    const getMetadata = vi.fn().mockResolvedValue([{}]);
    getFirebaseAdmin.mockReturnValue({
      firestore: { listCollections },
      storage: { bucket: () => ({ getMetadata }) },
    });

    await expect(checkReadiness()).resolves.toEqual({
      ready: true,
      firebase: "connected",
    });
    expect(listCollections).toHaveBeenCalledOnce();
    expect(getMetadata).toHaveBeenCalledOnce();
  });
});
