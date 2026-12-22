import { describe, expect, it } from "vitest";
import {
  moderationAuditIdempotencyKey,
  reportStatusTransition,
} from "../server/admin-router";

describe("admin moderation workflow", () => {
  it("allows only forward review decisions and makes repeats idempotent", () => {
    expect(reportStatusTransition("open", "reviewing")).toBe("change");
    expect(reportStatusTransition("reviewing", "resolved")).toBe("change");
    expect(reportStatusTransition("reviewing", "dismissed")).toBe("change");
    expect(reportStatusTransition("resolved", "resolved")).toBe("idempotent");
    expect(reportStatusTransition("dismissed", "open")).toBe("invalid");
    expect(reportStatusTransition("resolved", "reviewing")).toBe("invalid");
  });

  it("uses a stable operation key for retry-safe audit writes", () => {
    expect(moderationAuditIdempotencyKey(42, "resolved")).toBe("report:42:status:resolved");
    expect(moderationAuditIdempotencyKey(42, "resolved")).toBe(
      moderationAuditIdempotencyKey(42, "resolved"),
    );
    expect(moderationAuditIdempotencyKey(42, "resolved")).not.toBe(
      moderationAuditIdempotencyKey(43, "resolved"),
    );
  });
});
