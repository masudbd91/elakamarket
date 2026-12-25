import { beforeEach, describe, expect, it, vi } from "vitest";

const { verifyIdToken } = vi.hoisted(() => ({
  verifyIdToken: vi.fn(),
}));

vi.mock("../server/firebase-admin", () => ({
  getFirebaseAdmin: () => ({ auth: { verifyIdToken } }),
}));

import {
  resolveFirebaseIdToken,
  verifyFirebaseIdToken,
} from "../server/_core/firebase-auth";

describe("Firebase ID-token verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("verifies tokens with revocation checks enabled", async () => {
    const decoded = { uid: "auth-uid-1", phone_number: "+8801712345678" };
    verifyIdToken.mockResolvedValue(decoded);

    await expect(verifyFirebaseIdToken("id-token")).resolves.toBe(decoded);
    expect(verifyIdToken).toHaveBeenCalledWith("id-token", true);
  });

  it.each(["auth/invalid-id-token", "auth/id-token-expired"])(
    "rejects invalid or expired tokens without exposing verification details (%s)",
    async (code) => {
      verifyIdToken.mockRejectedValue(
        Object.assign(new Error("private verification detail"), { code }),
      );

      await expect(verifyFirebaseIdToken("id-token")).rejects.toMatchObject({
        code: "UNAUTHORIZED",
        message: "Firebase ID token is invalid or expired.",
      });
    },
  );

  it("returns no Firebase identity when the token header is absent", async () => {
    await expect(resolveFirebaseIdToken({})).resolves.toBeNull();
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it("resolves a verified identity from the Firebase token header", async () => {
    const decoded = { uid: "auth-uid-1" };
    verifyIdToken.mockResolvedValue(decoded);

    await expect(
      resolveFirebaseIdToken({ "x-firebase-id-token": "id-token" }),
    ).resolves.toBe(decoded);
    expect(verifyIdToken).toHaveBeenCalledWith("id-token", true);
  });

  it("rejects an empty Firebase token header", async () => {
    await expect(
      resolveFirebaseIdToken({ "x-firebase-id-token": "  " }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
