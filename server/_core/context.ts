import crypto from "crypto";
import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import { type ElakaUser, type User } from "../../drizzle/schema";
import { ENV } from "./env";
import { resolveFirebaseIdToken } from "./firebase-auth";
import type { DecodedIdToken } from "firebase-admin/auth";
import { getFirebaseAdmin } from "../firebase-admin";

export function hashElakaSessionToken(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  user: User | null;
  elakaUser?: ElakaUser | null;
  elakaSessionToken?: string | null;
  firebaseAuthUser: DecodedIdToken | null;
};

export async function createContext(opts: CreateExpressContextOptions): Promise<TrpcContext> {
  const firebaseAuthUser = await resolveFirebaseIdToken(opts.req.headers);
  const rawDeviceId = opts.req.headers["x-elaka-device-id"];
  const deviceId = Array.isArray(rawDeviceId) ? rawDeviceId[0] : rawDeviceId;
  let elakaUser: ElakaUser | null = null;
  if (firebaseAuthUser && deviceId) {
    const snapshot = await getFirebaseAdmin()
      .firestore
      .collection("elaka_users")
      .doc(firebaseAuthUser.uid)
      .get();
    if (snapshot.exists) {
      const user = snapshot.data() as ElakaUser & { authUid?: string };
      if (
        user.authUid === firebaseAuthUser.uid &&
        user.deviceId === deviceId
      ) {
        elakaUser = user;
      }
    }
  }
  const user: User | null = elakaUser
    ? ({
        id: elakaUser.id,
        openId: `elaka:${elakaUser.publicUserId}`,
        name: elakaUser.displayName,
        email: null,
        loginMethod: "phone",
        role:
          firebaseAuthUser?.admin === true ||
          ENV.adminElakaUserIds.has(elakaUser.id)
            ? "admin"
            : "user",
        createdAt: elakaUser.createdAt,
        updatedAt: elakaUser.updatedAt,
        lastSignedIn: elakaUser.verifiedAt,
      } as User)
    : null;

  return {
    req: opts.req,
    res: opts.res,
    user,
    elakaUser,
    elakaSessionToken: null,
    firebaseAuthUser,
  };
}
