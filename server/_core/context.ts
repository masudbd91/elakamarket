import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import { and, eq, gt } from "drizzle-orm";
import { elakaSessions, elakaUsers, type ElakaUser, type User } from "../../drizzle/schema";
import { getDb } from "../db";
import { sdk } from "./sdk";

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
  elakaUser?: ElakaUser | null;
  elakaSessionToken?: string | null;
};

async function resolveElakaSession(
  req: CreateExpressContextOptions["req"],
): Promise<{ user: ElakaUser | null; token: string | null }> {
  const rawHeader = req.headers["x-elaka-session"];
  const token = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (!token || typeof token !== "string" || token.trim().length < 16) {
    return { user: null, token: null };
  }

  try {
    const db = await getDb();
    if (!db) return { user: null, token: null };

    const now = new Date();
    const sessionRows = await db
      .select()
      .from(elakaSessions)
      .where(and(eq(elakaSessions.token, token.trim()), gt(elakaSessions.expiresAt, now)))
      .limit(1);

    if (sessionRows.length === 0) return { user: null, token: null };

    const userRows = await db
      .select()
      .from(elakaUsers)
      .where(eq(elakaUsers.id, sessionRows[0]!.userId))
      .limit(1);

    return {
      user: userRows[0] ?? null,
      token: token.trim(),
    };
  } catch {
    return { user: null, token: null };
  }
}

export async function createContext(opts: CreateExpressContextOptions): Promise<TrpcContext> {
  let user: User | null = null;

  try {
    user = await sdk.authenticateRequest(opts.req);
  } catch {
    user = null;
  }

  const elaka = await resolveElakaSession(opts.req);

  return {
    req: opts.req,
    res: opts.res,
    user,
    elakaUser: elaka.user,
    elakaSessionToken: elaka.token,
  };
}
