import { afterEach, describe, expect, it, vi } from "vitest";

const getDb = vi.hoisted(() => vi.fn());

vi.mock("../server/db", () => ({ getDb }));

import { checkReadiness } from "../server/readiness";

const originalNodeEnv = process.env.NODE_ENV;
const originalDatabaseUrl = process.env.DATABASE_URL;

afterEach(() => {
  vi.restoreAllMocks();
  if (originalNodeEnv === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
  else process.env.NODE_ENV = originalNodeEnv;
  if (originalDatabaseUrl === undefined) Reflect.deleteProperty(process.env, "DATABASE_URL");
  else process.env.DATABASE_URL = originalDatabaseUrl;
  getDb.mockReset();
});

describe("readiness checks", () => {
  it("keeps missing-database development servers usable", async () => {
    process.env.NODE_ENV = "development";
    delete process.env.DATABASE_URL;

    await expect(checkReadiness()).resolves.toEqual({
      ready: true,
      database: "not_configured",
    });
    expect(getDb).not.toHaveBeenCalled();
  });

  it("fails closed when production has no database configured", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.DATABASE_URL;

    const result = await checkReadiness();

    expect(result).toEqual({ ready: false, database: "not_configured" });
    expect(JSON.stringify(result)).not.toContain("DATABASE_URL");
    expect(getDb).not.toHaveBeenCalled();
  });

  it("reports an unavailable database without exposing connection details", async () => {
    process.env.NODE_ENV = "production";
    process.env.DATABASE_URL = "mysql://user:secret@example.test/elaka";
    getDb.mockResolvedValue(null);

    const result = await checkReadiness();

    expect(result).toEqual({ ready: false, database: "unavailable" });
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  it("reports a successful dependency probe", async () => {
    process.env.NODE_ENV = "production";
    process.env.DATABASE_URL = "mysql://user:secret@example.test/elaka";
    const execute = vi.fn().mockResolvedValue({});
    getDb.mockResolvedValue({ execute });

    await expect(checkReadiness()).resolves.toEqual({
      ready: true,
      database: "connected",
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
