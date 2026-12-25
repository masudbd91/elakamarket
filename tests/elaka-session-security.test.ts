import { describe, expect, it } from "vitest";
import {
  currentElakaSessionCookie,
  getElakaSessionCookieName,
  getElakaSessionCookieOptions,
} from "../server/_core/cookies";
import { generateSecureDeviceId } from "../lib/secure-random";

describe("Elaka web session security", () => {
  it("uses an HttpOnly Secure SameSite=None host cookie for HTTPS requests", () => {
    const req = {
      protocol: "https",
      headers: {},
    } as any;

    expect(getElakaSessionCookieName(req)).toBe("__Host-elaka_session_v1");
    expect(getElakaSessionCookieOptions(req)).toEqual({
      httpOnly: true,
      path: "/",
      sameSite: "none",
      secure: true,
    });
  });

  it("reads only the current Elaka cookie name", () => {
    const req = {
      protocol: "https",
      headers: { cookie: "__Host-elaka_session_v1=session-secret" },
    } as any;

    expect(currentElakaSessionCookie(req)).toBe("session-secret");
  });

  it("generates a 128-bit device ID without Math.random", () => {
    const id = generateSecureDeviceId("web");

    expect(id).toMatch(/^elaka_[a-z]+_[a-f0-9]{32}$/);
    expect(id).not.toContain("undefined");
  });
});
