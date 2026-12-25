import { TRPCError } from "@trpc/server";
import type { DecodedIdToken } from "firebase-admin/auth";
import { getFirebaseAdmin } from "../firebase-admin";

export async function verifyFirebaseIdToken(
  token: string,
): Promise<DecodedIdToken> {
  const normalizedToken = token.trim();
  if (!normalizedToken) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "A Firebase ID token is required.",
    });
  }

  let auth: ReturnType<typeof getFirebaseAdmin>["auth"];
  try {
    auth = getFirebaseAdmin().auth;
  } catch {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Firebase authentication is not configured on the server.",
    });
  }

  try {
    return await auth.verifyIdToken(normalizedToken, true);
  } catch {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Firebase ID token is invalid or expired.",
    });
  }
}

export async function resolveFirebaseIdToken(
  headers: Record<string, string | string[] | undefined>,
): Promise<DecodedIdToken | null> {
  const rawToken = headers["x-firebase-id-token"];
  if (rawToken === undefined) return null;

  const token = Array.isArray(rawToken) ? rawToken[0] : rawToken;
  if (!token?.trim()) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "Firebase ID token header is empty.",
    });
  }
  return verifyFirebaseIdToken(token);
}
