import { afterEach, describe, expect, it, vi } from "vitest";
import type { Server } from "node:http";

vi.mock("../server/readiness", () => ({
  checkReadiness: async () => ({ ready: true, firebase: "connected" }),
}));

import { createApp } from "../server/_core/index";
import { sanitizeLogFields } from "../server/_core/observability";

let server: Server | undefined;

afterEach(async () => {
  if (!server) return;
  await new Promise<void>((resolve, reject) => {
    server?.close((error) => (error ? reject(error) : resolve()));
  });
  server = undefined;
});

describe("health and observability", () => {
  it("keeps health as a liveness check and reports readiness", async () => {
    const app = createApp();
    server = app.listen(0);
    await new Promise<void>((resolve) => server?.once("listening", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("missing test port");
    const base = `http://127.0.0.1:${address.port}`;

    const health = await fetch(`${base}/api/health`, { headers: { "x-request-id": "health-test" } });
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true });
    expect(health.headers.get("x-request-id")).toBe("health-test");

    const readiness = await fetch(`${base}/api/readiness`);
    expect(readiness.status).toBe(200);
    expect(await readiness.json()).toMatchObject({ ready: true });
  });

  it("omits tokens, OTPs, phone numbers, and chat bodies from structured fields", () => {
    const sanitized = sanitizeLogFields({
      requestId: "safe-id",
      authorization: "Bearer secret-token",
      otp: "123456",
      phoneNumber: "+8801700000000",
      chatBody: "private message",
      nested: { cookie: "session-secret", status: "ok" },
    });

    expect(sanitized).toEqual({ requestId: "safe-id", nested: { status: "ok" } });
    expect(JSON.stringify(sanitized)).not.toMatch(/secret-token|123456|8801700000000|private message/);
  });
});
