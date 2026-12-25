import { describe, expect, it } from "vitest";
import { getFirebaseClientConfig } from "../lib/firebase-config";

describe("Firebase client configuration", () => {
  it("fails closed when required public configuration is missing", () => {
    expect(() => getFirebaseClientConfig({})).toThrow(
      /Firebase client configuration is incomplete: EXPO_PUBLIC_FIREBASE_API_KEY/,
    );
  });
});
