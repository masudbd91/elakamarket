import crypto from "crypto";
import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import { and, eq, gt } from "drizzle-orm";
import { elakaSessions, elakaUsers, type ElakaUser, type User } from "../../drizzle/schema";
import { getDb } from "../db";
import { currentElakaSessionCookie } from "./cookies";
import { ENV } from "./env";

export function hashElakaSessionToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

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
  const token = currentElakaSessionCookie(req) ??
    (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader);
  if (!token || typeof token !== "string" || token.trim().length < 16) {
    return { user: null, token: null };
  }

  try {
    const db = await getDb();
    if (!db) return { user: null, token: null };

    const now = new Date();
    const normalizedToken = token.trim();
    const tokenHash = hashElakaSessionToken(normalizedToken);
    const hashedSessionRows = await db
      .select()
      .from(elakaSessions)
      .where(and(eq(elakaSessions.tokenHash, tokenHash), gt(elakaSessions.expiresAt, now)))
      .limit(1);

    // One-release compatibility fallback for rows created before tokenHash existed.
    // Successful legacy use immediately removes the plaintext value.
    const sessionRows = hashedSessionRows.length
      ? hashedSessionRows
      : await db
          .select()
          .from(elakaSessions)
          .where(and(eq(elakaSessions.token, normalizedToken), gt(elakaSessions.expiresAt, now)))
          .limit(1);

    if (sessionRows.length === 0) return { user: null, token: null };

    const userRows = await db
      .select()
      .from(elakaUsers)
      .where(eq(elakaUsers.id, sessionRows[0]!.userId))
      .limit(1);

    const user = userRows[0] ?? null;
    const session = sessionRows[0]!;
    if (!user || session.deviceId !== user.deviceId) return { user: null, token: null };
    if (!session.tokenHash && session.token === normalizedToken) {
      await db
        .update(elakaSessions)
        .set({ tokenHash, token: null })
        .where(eq(elakaSessions.id, session.id));
    }
    return { user, token: normalizedToken };
  } catch {
    return { user: null, token: null };
  }
}

export async function createContext(opts: CreateExpressContextOptions): Promise<TrpcContext> {
  const elaka = await resolveElakaSession(opts.req);
  const user: User | null = elaka.user
    ? ({
        id: elaka.user.id,
        openId: `elaka:${elaka.user.publicUserId}`,
        name: elaka.user.displayName,
        email: null,
        loginMethod: "phone",
        role: ENV.adminElakaUserIds.has(elaka.user.id) ? "admin" : "user",
        createdAt: elaka.user.createdAt,
        updatedAt: elaka.user.updatedAt,
        lastSignedIn: elaka.user.verifiedAt,
      } as User)
    : null;

  return {
    req: opts.req,
    res: opts.res,
    user,
    elakaUser: elaka.user,
    elakaSessionToken: elaka.token,
  };
}
