import { afterEach, describe, expect, it } from "vitest";
import {
  hashOtpCode,
  otpCodeMatches,
  sendOtpSmsOrPreview,
} from "../server/elaka-router";

const originalEnv = {
  nodeEnv: process.env.NODE_ENV,
  smsUrl: process.env.BANGLADESH_SMS_API_URL,
  smsKey: process.env.BANGLADESH_SMS_API_KEY,
  preview: process.env.ELAKA_ALLOW_PREVIEW_OTP,
};

afterEach(() => {
  process.env.NODE_ENV = originalEnv.nodeEnv;
  process.env.BANGLADESH_SMS_API_URL = originalEnv.smsUrl;
  process.env.BANGLADESH_SMS_API_KEY = originalEnv.smsKey;
  process.env.ELAKA_ALLOW_PREVIEW_OTP = originalEnv.preview;
});

describe("OTP production safety", () => {
  it("fails closed without SMS credentials in production and never returns a preview code", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.BANGLADESH_SMS_API_URL;
    delete process.env.BANGLADESH_SMS_API_KEY;
    process.env.ELAKA_ALLOW_PREVIEW_OTP = "1";

    await expect(sendOtpSmsOrPreview("+8801712345678", "123456")).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
  });

  it("fails closed when the configured SMS gateway rejects the request", async () => {
    process.env.NODE_ENV = "production";
    process.env.BANGLADESH_SMS_API_URL = "https://sms.example.test";
    process.env.BANGLADESH_SMS_API_KEY = "test-key";
    process.env.ELAKA_ALLOW_PREVIEW_OTP = "1";
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () =>
      new Response("gateway unavailable", { status: 503 });

    try {
      await expect(sendOtpSmsOrPreview("+8801712345678", "123456")).rejects.toMatchObject({
        code: "INTERNAL_SERVER_ERROR",
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("compares hashed OTPs and retains legacy plaintext compatibility", () => {
    const hash = hashOtpCode("123456");
    expect(hash).toHaveLength(64);
    expect(hash).not.toContain("123456");
    expect(otpCodeMatches(hash, "123456")).toBe(true);
    expect(otpCodeMatches(hash, "123457")).toBe(false);
    expect(otpCodeMatches("123456", "123456")).toBe(true);
  });
});
