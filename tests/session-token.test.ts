import { describe, expect, it } from "vitest";
import { hashElakaSessionToken } from "../server/_core/context";

describe("Elaka durable session tokens", () => {
  it("hashes tokens deterministically without retaining the raw value", () => {
    const raw =
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const hash = hashElakaSessionToken(raw);

    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).toBe(hashElakaSessionToken(raw));
    expect(hash).not.toBe(raw);
  });

  it("changes the stored lookup value when the presented token changes", () => {
    expect(hashElakaSessionToken("session-a")).not.toBe(
      hashElakaSessionToken("session-b"),
    );
  });
});
