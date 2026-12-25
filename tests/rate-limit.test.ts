import { afterEach, describe, expect, it, vi } from "vitest";
import {
  enforceRateLimit,
  resetRateLimitState,
} from "../server/rate-limit";

const originalUrl = process.env.REDIS_REST_URL;
const originalToken = process.env.REDIS_REST_TOKEN;
const req = {
  headers: { "x-forwarded-for": "198.51.100.10" },
  ip: undefined,
  socket: { remoteAddress: undefined },
} as any;

function response() {
  return { setHeader: vi.fn() };
}

afterEach(() => {
  resetRateLimitState();
  vi.restoreAllMocks();
  if (originalUrl === undefined) delete process.env.REDIS_REST_URL;
  else process.env.REDIS_REST_URL = originalUrl;
  if (originalToken === undefined) delete process.env.REDIS_REST_TOKEN;
  else process.env.REDIS_REST_TOKEN = originalToken;
});

describe("rate-limit fallback", () => {
  it("uses the in-memory limiter when Redis is not configured", async () => {
    delete process.env.REDIS_REST_URL;
    delete process.env.REDIS_REST_TOKEN;
    const res = response();

    await enforceRateLimit(req, res, "test-disabled", {}, { limit: 1, windowMs: 60_000 });
    await expect(
      enforceRateLimit(req, res, "test-disabled", {}, { limit: 1, windowMs: 60_000 }),
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(res.setHeader).toHaveBeenCalledWith("Retry-After", expect.any(String));
  });

  it("falls back without leaking credentials when Redis is unavailable", async () => {
    process.env.REDIS_REST_URL = "https://redis.example.test";
    process.env.REDIS_REST_TOKEN = "secret-token-that-must-not-be-logged";
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network unavailable")));
    const res = response();

    await enforceRateLimit(req, res, "test-outage", {}, { limit: 1, windowMs: 60_000 });
    await expect(
      enforceRateLimit(req, res, "test-outage", {}, { limit: 1, windowMs: 60_000 }),
    ).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(String(vi.mocked(fetch).mock.calls[0]?.[1])).not.toContain("secret-token");
  });
});
