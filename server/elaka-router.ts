import crypto from "crypto";
import { TRPCError } from "@trpc/server";
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import {
  chatMessages,
  chatRequests,
  chatThreads,
  communityComments,
  communityLikes,
  communityPosts,
  elakaSessions,
  elakaUsers,
  listingFavorites,
  listings,
  localPlaces,
  neighborhoods,
  phoneOtps,
  userBlocks,
  userReports,
  type ElakaUser,
  type Neighborhood,
} from "../drizzle/schema";
import {
  haversineDistanceKm,
  isEligibleSecondaryNeighborhood,
  maskBangladeshPhone,
  MAX_SECONDARY_NEIGHBORHOOD_KM,
  normalizeBangladeshPhone,
} from "../shared/elaka";
import {
  firebaseProtectedProcedure,
  publicProcedure,
  router,
} from "./_core/trpc";
import { hashElakaSessionToken } from "./_core/context";
import { decideFirebasePhoneBinding } from "./_core/firebase-phone-binding";
import { getDb } from "./db";
import { ensureElakaSeeded } from "./seed";
import {
  fetchLiveNearbyPlaces,
  getBrowserGoogleMapsJsUrl,
  reverseGeocodeAreaLabel,
} from "./nearby-discovery";
import { getOwnedElakaMediaKey, storageDelete, storagePut } from "./storage";
import { enforceRateLimit } from "./rate-limit";
import {
  getElakaSessionCookieName,
  getElakaSessionCookieOptions,
} from "./_core/cookies";

const OTP_REQUEST_COOLDOWN_MS = 60 * 1000;
const OTP_REQUEST_WINDOW_MS = 60 * 60 * 1000;
const OTP_INVALID_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const OTP_INVALID_ATTEMPT_LIMIT = 5;
const MAX_INVALID_OTP_ATTEMPT_KEYS = 10_000;
const MAX_FEED_PAGE_SIZE = 100;
const DEFAULT_FEED_PAGE_SIZE = 50;
const MAX_CHAT_PAGE_SIZE = 100;

type InvalidOtpAttempt = {
  count: number;
  firstAttemptAt: number;
  lastAttemptAt: number;
};

// This is intentionally process-local and bounded. Database-backed OTP rows remain the
// source of truth for request limits, while this short-lived map avoids repeated guesses
// during a single process lifetime without adding another persistence dependency.
const invalidOtpAttempts = new Map<string, InvalidOtpAttempt>();

function cleanupInvalidOtpAttempts(now: number): void {
  for (const [key, attempt] of invalidOtpAttempts) {
    if (now - attempt.firstAttemptAt >= OTP_INVALID_ATTEMPT_WINDOW_MS) {
      invalidOtpAttempts.delete(key);
    }
  }
  while (invalidOtpAttempts.size > MAX_INVALID_OTP_ATTEMPT_KEYS) {
    const oldestKey = invalidOtpAttempts.keys().next().value as
      | string
      | undefined;
    if (!oldestKey) break;
    invalidOtpAttempts.delete(oldestKey);
  }
}

function getRequestIp(req: {
  headers?: Record<string, string | string[] | undefined>;
  ip?: string;
  socket?: { remoteAddress?: string };
}): string | null {
  const forwarded = req.headers?.["x-forwarded-for"];
  const forwardedIp = Array.isArray(forwarded)
    ? forwarded[0]
    : forwarded?.split(",")[0];
  const ip =
    forwardedIp?.trim() || req.ip?.trim() || req.socket?.remoteAddress?.trim();
  return ip || null;
}

function getInvalidOtpAttemptKeys(
  req: {
    headers?: Record<string, string | string[] | undefined>;
    ip?: string;
    socket?: { remoteAddress?: string };
  },
  phone: string,
  deviceId: string,
): string[] {
  const deviceKey = `otp:${phone}:${deviceId}`;
  const ip = getRequestIp(req);
  return ip ? [deviceKey, `${deviceKey}:${ip}`] : [deviceKey];
}

function isInvalidOtpVerificationThrottled(
  keys: string[],
  now: number,
): boolean {
  cleanupInvalidOtpAttempts(now);
  return keys.some((key) => {
    const attempt = invalidOtpAttempts.get(key);
    return Boolean(
      attempt &&
      now - attempt.firstAttemptAt < OTP_INVALID_ATTEMPT_WINDOW_MS &&
      attempt.count >= OTP_INVALID_ATTEMPT_LIMIT,
    );
  });
}

function recordInvalidOtpVerification(keys: string[], now: number): boolean {
  cleanupInvalidOtpAttempts(now);
  let throttled = false;
  for (const key of keys) {
    const previous = invalidOtpAttempts.get(key);
    const attempt =
      previous && now - previous.firstAttemptAt < OTP_INVALID_ATTEMPT_WINDOW_MS
        ? { ...previous, count: previous.count + 1, lastAttemptAt: now }
        : { count: 1, firstAttemptAt: now, lastAttemptAt: now };
    invalidOtpAttempts.delete(key);
    invalidOtpAttempts.set(key, attempt);
    if (attempt.count >= OTP_INVALID_ATTEMPT_LIMIT) throttled = true;
  }
  cleanupInvalidOtpAttempts(now);
  return throttled;
}

function clearInvalidOtpVerificationAttempts(keys: string[]): void {
  for (const key of keys) invalidOtpAttempts.delete(key);
}

const elakaProtectedProcedure = publicProcedure.use(async ({ ctx, next }) => {
  if (!ctx.elakaUser) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message:
        "Verify your Bangladesh phone number on this device to continue.",
    });
  }
  return next({
    ctx: {
      ...ctx,
      elakaUser: ctx.elakaUser,
    },
  });
});

async function requireDb() {
  const db = await getDb();
  if (!db) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Database connection unavailable.",
    });
  }
  await ensureElakaSeeded();
  return db;
}

function requireFirebaseBangladeshPhone(phoneNumber: string | undefined): string {
  if (!phoneNumber) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "The verified Firebase account does not contain a phone number.",
    });
  }
  const normalized = normalizeBangladeshPhone(phoneNumber);
  if (!normalized.ok) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Elaka requires a verified Bangladesh mobile number.",
    });
  }
  return normalized.e164;
}

async function loadFirebasePhoneBinding(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  phone: string,
  deviceId: string,
  allowDeviceTransfer = false,
) {
  const [byDevice, byPhone] = await Promise.all([
    db
      .select()
      .from(elakaUsers)
      .where(eq(elakaUsers.deviceId, deviceId))
      .limit(1),
    db
      .select()
      .from(elakaUsers)
      .where(eq(elakaUsers.phone, phone))
      .limit(1),
  ]);
  const accountByDevice = byDevice[0] ?? null;
  const accountByPhone = byPhone[0] ?? null;
  const decision = decideFirebasePhoneBinding(
    phone,
    deviceId,
    accountByDevice,
    accountByPhone,
    allowDeviceTransfer,
  );
  return { accountByDevice, accountByPhone, decision };
}

function throwFirebaseBindingConflict(
  kind: "device-conflict" | "transfer-required",
): never {
  throw new TRPCError({
    code: "CONFLICT",
    message:
      kind === "device-conflict"
        ? "This device is already bound to a different phone number."
        : "This phone number is already verified on another device. Confirm the account transfer to continue.",
  });
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (("code" in error && error.code === "ER_DUP_ENTRY") ||
      ("errno" in error && error.errno === 1062))
  );
}

async function generatePublicUserId(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = `ELK-${String(crypto.randomInt(0, 1_000_000)).padStart(6, "0")}`;
    const existing = await db
      .select({ id: elakaUsers.id })
      .from(elakaUsers)
      .where(eq(elakaUsers.publicUserId, candidate))
      .limit(1);
    if (existing.length === 0) return candidate;
  }
  throw new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message: "Could not allocate a public user ID.",
  });
}

function getTargetNeighborhoodIds(
  user: ElakaUser,
  requestedScope?: "primary" | "secondary" | "both",
): number[] {
  const scope = requestedScope ?? user.activeScope;
  if (scope === "primary") return [user.primaryNeighborhoodId];
  if (scope === "secondary" && user.secondaryNeighborhoodId) {
    return [user.secondaryNeighborhoodId];
  }
  return user.secondaryNeighborhoodId
    ? [user.primaryNeighborhoodId, user.secondaryNeighborhoodId]
    : [user.primaryNeighborhoodId];
}

function requireConnectedNeighborhood(
  user: ElakaUser,
  neighborhoodId: number,
): void {
  const connectedIds = getTargetNeighborhoodIds(user, "both");
  if (!connectedIds.includes(neighborhoodId)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "You can only use your verified connected neighborhoods.",
    });
  }
}

async function hasUserBlock(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  firstUserId: number,
  secondUserId: number,
): Promise<boolean> {
  const rows = await db
    .select({ id: userBlocks.id })
    .from(userBlocks)
    .where(
      or(
        and(
          eq(userBlocks.blockerId, firstUserId),
          eq(userBlocks.blockedId, secondUserId),
        ),
        and(
          eq(userBlocks.blockerId, secondUserId),
          eq(userBlocks.blockedId, firstUserId),
        ),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

function hydrateUserProfile(user: ElakaUser, nbMap: Map<number, Neighborhood>) {
  const primary = nbMap.get(user.primaryNeighborhoodId) ?? null;
  const secondary = user.secondaryNeighborhoodId
    ? (nbMap.get(user.secondaryNeighborhoodId) ?? null)
    : null;
  return {
    id: user.id,
    publicUserId: user.publicUserId,
    phone: user.phone,
    maskedPhone: maskBangladeshPhone(user.phone),
    deviceId: user.deviceId,
    displayName: user.displayName,
    avatarColor: user.avatarColor,
    trustScoreTenths: user.trustScoreTenths,
    primaryNeighborhoodId: user.primaryNeighborhoodId,
    secondaryNeighborhoodId: user.secondaryNeighborhoodId,
    activeScope: user.activeScope,
    firstBadgeUnlocked: user.firstBadgeUnlocked,
    verifiedAt: user.verifiedAt,
    primaryNeighborhood: primary,
    secondaryNeighborhood: secondary,
  };
}

function requireOwnedElakaMediaUrl(
  value: string | null | undefined,
  userId: number,
): void {
  if (
    value !== null &&
    value !== undefined &&
    !getOwnedElakaMediaKey(value, userId)
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Image must be an Elaka-uploaded image owned by this account.",
    });
  }
}

export function hashOtpCode(code: string): string {
  return crypto.createHash("sha256").update(code, "utf8").digest("hex");
}

export function otpCodeMatches(
  storedCode: string,
  suppliedCode: string,
): boolean {
  const suppliedHash = hashOtpCode(suppliedCode.trim());
  const expected = /^[a-f0-9]{64}$/i.test(storedCode)
    ? storedCode.toLowerCase()
    : storedCode;
  const actual = /^[a-f0-9]{64}$/i.test(storedCode)
    ? suppliedHash
    : suppliedCode.trim();
  const expectedBytes = Buffer.from(expected, "utf8");
  const actualBytes = Buffer.from(actual, "utf8");
  return (
    expectedBytes.length === actualBytes.length &&
    crypto.timingSafeEqual(expectedBytes, actualBytes)
  );
}

function isPreviewOtpAllowed(): boolean {
  return process.env.NODE_ENV === "test";
}

/**
 * Pluggable SMS dispatch helper.
 * When BANGLADESH_SMS_API_URL + BANGLADESH_SMS_API_KEY are configured in production secrets,
 * it dispatches a real SMS; otherwise it operates in Preview OTP mode for testing.
 */
export async function sendOtpSmsOrPreview(
  phone: string,
  code: string,
): Promise<{
  deliveryMode: "sms" | "preview";
  previewCode?: string;
}> {
  const smsUrl = process.env.BANGLADESH_SMS_API_URL;
  const smsKey = process.env.BANGLADESH_SMS_API_KEY;
  if (!smsUrl || !smsKey) {
    if (isPreviewOtpAllowed())
      return { deliveryMode: "preview", previewCode: code };
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message:
        "Verification service is temporarily unavailable. Please try again later.",
    });
  }

  try {
    const normalizedUrl = /^https?:\/\//i.test(smsUrl)
      ? smsUrl
      : `https://${smsUrl}`;
    const infobipUrl = /\.api\.infobip\.com\/?$/i.test(normalizedUrl)
      ? `${normalizedUrl.replace(/\/+$/, "")}/sms/3/messages`
      : normalizedUrl;
    const resp = await fetch(infobipUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `App ${smsKey}`,
      },
      body: JSON.stringify({
        messages: [
          {
            destinations: [{ to: phone }],
            sender: process.env.BANGLADESH_SMS_SENDER || "15999417",
            content: {
              text: `Elaka (এলাকা) verification code: ${code}. Valid for 5 minutes.`,
            },
          },
        ],
      }),
    });
    if (resp.ok) return { deliveryMode: "sms" };
    const errorBody = await resp.text().catch(() => "");
    console.warn(
      `[Elaka SMS] Infobip rejected request (${resp.status}): ${errorBody.slice(0, 300)}`,
    );
  } catch (err) {
    console.warn("[Elaka SMS] SMS gateway error:", err);
  }

  if (isPreviewOtpAllowed())
    return { deliveryMode: "preview", previewCode: code };
  throw new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message:
      "Verification service is temporarily unavailable. Please try again later.",
  });
}

export const elakaRouter = router({
  safety: router({
    isBlocked: elakaProtectedProcedure
      .input(z.object({ userId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        if (input.userId === ctx.elakaUser.id) return { blocked: false };
        const db = await requireDb();
        return {
          blocked: await hasUserBlock(db, ctx.elakaUser.id, input.userId),
        };
      }),
    blockUser: elakaProtectedProcedure
      .input(z.object({ userId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        if (input.userId === ctx.elakaUser.id)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "You cannot block yourself.",
          });
        const db = await requireDb();
        const target = await db
          .select({ id: elakaUsers.id })
          .from(elakaUsers)
          .where(eq(elakaUsers.id, input.userId))
          .limit(1);
        if (!target.length)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Elaka user not found.",
          });
        const existing = await db
          .select({ id: userBlocks.id })
          .from(userBlocks)
          .where(
            and(
              eq(userBlocks.blockerId, ctx.elakaUser.id),
              eq(userBlocks.blockedId, input.userId),
            ),
          )
          .limit(1);
        if (!existing.length)
          await db
            .insert(userBlocks)
            .values({ blockerId: ctx.elakaUser.id, blockedId: input.userId });
        return { blocked: true };
      }),
    unblockUser: elakaProtectedProcedure
      .input(z.object({ userId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        await db
          .delete(userBlocks)
          .where(
            and(
              eq(userBlocks.blockerId, ctx.elakaUser.id),
              eq(userBlocks.blockedId, input.userId),
            ),
          );
        return { blocked: false };
      }),
    submitReport: elakaProtectedProcedure
      .input(
        z.object({
          targetType: z.enum(["user", "listing", "post", "chat"]),
          targetId: z.number().int().positive(),
          reason: z.string().trim().min(2).max(80),
          details: z.string().trim().max(2000).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        await enforceRateLimit(
          ctx.req,
          ctx.res,
          "safety-report",
          { userId: ctx.elakaUser.id, deviceId: ctx.elakaUser.deviceId },
          { limit: 10, windowMs: 60 * 60 * 1000 },
        );
        if (input.targetType === "user" && input.targetId === ctx.elakaUser.id)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "You cannot report yourself.",
          });
        const db = await requireDb();
        const duplicate = await db
          .select({ id: userReports.id })
          .from(userReports)
          .where(
            and(
              eq(userReports.reporterId, ctx.elakaUser.id),
              eq(userReports.targetType, input.targetType),
              eq(userReports.targetId, input.targetId),
              eq(userReports.reason, input.reason),
            ),
          )
          .limit(1);
        if (duplicate.length)
          throw new TRPCError({
            code: "CONFLICT",
            message: "You have already submitted this report.",
          });
        const [created] = await db
          .insert(userReports)
          .values({
            reporterId: ctx.elakaUser.id,
            targetType: input.targetType,
            targetId: input.targetId,
            reason: input.reason,
            details: input.details?.trim() || null,
            status: "open",
          })
          .$returningId();
        return { reportId: created!.id, status: "open" as const };
      }),
    myReports: elakaProtectedProcedure.query(async ({ ctx }) => {
      const db = await requireDb();
      return db
        .select()
        .from(userReports)
        .where(eq(userReports.reporterId, ctx.elakaUser.id))
        .orderBy(desc(userReports.createdAt))
        .limit(100);
    }),
  }),
  auth: router({
    checkFirebasePhoneBinding: firebaseProtectedProcedure
      .input(z.object({ deviceId: z.string().min(8).max(128) }))
      .mutation(async ({ ctx, input }) => {
        await enforceRateLimit(
          ctx.req,
          ctx.res,
          "auth-firebase-binding",
          { deviceId: input.deviceId },
          { limit: 30, windowMs: 15 * 60 * 1000 },
        );
        const phone = requireFirebaseBangladeshPhone(
          ctx.firebaseAuthUser.phone_number,
        );
        const db = await requireDb();
        const { decision } = await loadFirebasePhoneBinding(
          db,
          phone,
          input.deviceId,
        );
        if (decision.kind === "device-conflict") {
          throwFirebaseBindingConflict("device-conflict");
        }
        return {
          isExistingAccount:
            decision.kind === "same-device" ||
            decision.kind === "transfer-required",
          isDeviceTransfer: decision.kind === "transfer-required",
          isReturningSameDevice: decision.kind === "same-device",
        };
      }),

    completeFirebaseOnboarding: firebaseProtectedProcedure
      .input(
        z.object({
          deviceId: z.string().min(8).max(128),
          allowDeviceTransfer: z.boolean().default(false),
          displayName: z.string().trim().min(2).max(60).optional(),
          primaryNeighborhoodId: z.number().int().positive().optional(),
          secondaryNeighborhoodId: z
            .number()
            .int()
            .positive()
            .nullable()
            .optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        await enforceRateLimit(
          ctx.req,
          ctx.res,
          "auth-firebase-onboarding",
          { deviceId: input.deviceId },
          { limit: 12, windowMs: 15 * 60 * 1000 },
        );
        const phone = requireFirebaseBangladeshPhone(
          ctx.firebaseAuthUser.phone_number,
        );
        const db = await requireDb();
        const { accountByPhone, decision } = await loadFirebasePhoneBinding(
          db,
          phone,
          input.deviceId,
          input.allowDeviceTransfer,
        );
        if (decision.kind === "device-conflict") {
          throwFirebaseBindingConflict("device-conflict");
        }
        if (decision.kind === "transfer-required") {
          throwFirebaseBindingConflict("transfer-required");
        }

        const allNb = await db.select().from(neighborhoods);
        const nbMap = new Map(allNb.map((n) => [n.id, n]));
        let userRecord: ElakaUser;

        if (decision.kind === "same-device" || decision.kind === "transfer") {
          if (!accountByPhone) {
            throw new TRPCError({
              code: "CONFLICT",
              message: "The phone account changed. Please verify again.",
            });
          }
          if (decision.kind === "transfer") {
            try {
              await db
                .update(elakaUsers)
                .set({ deviceId: input.deviceId })
                .where(eq(elakaUsers.id, accountByPhone.id));
            } catch (error) {
              if (isDuplicateKeyError(error)) {
                throwFirebaseBindingConflict("device-conflict");
              }
              throw error;
            }
            await db
              .delete(elakaSessions)
              .where(eq(elakaSessions.userId, accountByPhone.id));
            userRecord = { ...accountByPhone, deviceId: input.deviceId };
          } else {
            userRecord = accountByPhone;
          }
        } else {
          const displayName = input.displayName?.trim();
          if (!displayName || displayName.length < 2) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Please enter your name to finish setting up your account.",
            });
          }
          const primaryId = input.primaryNeighborhoodId;
          if (!primaryId) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Please select your primary neighborhood first.",
            });
          }
          const primaryNb = nbMap.get(primaryId);
          if (!primaryNb) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Selected primary neighborhood not found.",
            });
          }
          const secondaryId = input.secondaryNeighborhoodId ?? null;
          if (secondaryId !== null) {
            const secondaryNb = nbMap.get(secondaryId);
            if (!secondaryNb) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: "Selected nearby neighborhood not found.",
              });
            }
            const eligibility = isEligibleSecondaryNeighborhood(
              primaryNb,
              secondaryNb,
            );
            if (!eligibility.eligible) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: `Your second neighborhood must be within ${MAX_SECONDARY_NEIGHBORHOOD_KM} km of ${primaryNb.nameEn}.`,
              });
            }
          }

          const palette = [
            "#2C99D6",
            "#EB2F33",
            "#1E7CB3",
            "#0F766E",
            "#D97706",
          ];
          const avatarColor = palette[crypto.randomInt(0, palette.length)]!;
          try {
            const [inserted] = await db
              .insert(elakaUsers)
              .values({
                publicUserId: await generatePublicUserId(db),
                phone,
                deviceId: input.deviceId,
                displayName,
                avatarColor,
                trustScoreTenths: 365,
                primaryNeighborhoodId: primaryId,
                secondaryNeighborhoodId: secondaryId,
                activeScope: secondaryId ? "both" : "primary",
              })
              .$returningId();
            const createdRows = await db
              .select()
              .from(elakaUsers)
              .where(eq(elakaUsers.id, inserted!.id))
              .limit(1);
            userRecord = createdRows[0]!;
          } catch (error) {
            if (isDuplicateKeyError(error)) {
              throw new TRPCError({
                code: "CONFLICT",
                message: "This phone number or device is already linked to an account.",
              });
            }
            throw error;
          }
        }

        const token = crypto.randomBytes(32).toString("hex");
        await db.insert(elakaSessions).values({
          tokenHash: hashElakaSessionToken(token),
          userId: userRecord.id,
          deviceId: input.deviceId,
          expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
        });
        if (typeof ctx.res.cookie === "function") {
          ctx.res.cookie(
            getElakaSessionCookieName(ctx.req),
            token,
            getElakaSessionCookieOptions(ctx.req),
          );
        }
        return { token, user: hydrateUserProfile(userRecord, nbMap) };
      }),

    deviceStatus: publicProcedure
      .input(z.object({ deviceId: z.string().min(8).max(128) }))
      .query(async ({ ctx, input }) => {
        await enforceRateLimit(
          ctx.req,
          ctx.res,
          "auth-device-status",
          { deviceId: input.deviceId },
          { limit: 30, windowMs: 15 * 60 * 1000 },
        );
        const db = await requireDb();
        const allNb = await db.select().from(neighborhoods);
        const nbMap = new Map(allNb.map((n) => [n.id, n]));

        // If valid session already exists, return hydrated user directly
        if (ctx.elakaUser) {
          return {
            authenticated: true as const,
            deviceBound: true,
            boundMaskedPhone: maskBangladeshPhone(ctx.elakaUser.phone),
            user: hydrateUserProfile(ctx.elakaUser, nbMap),
          };
        }

        const boundRows = await db
          .select()
          .from(elakaUsers)
          .where(eq(elakaUsers.deviceId, input.deviceId))
          .limit(1);

        if (boundRows.length > 0) {
          const boundUser = boundRows[0]!;
          return {
            authenticated: false as const,
            deviceBound: true,
            boundMaskedPhone: maskBangladeshPhone(boundUser.phone),
            user: null,
          };
        }

        return {
          authenticated: false as const,
          deviceBound: false,
          boundMaskedPhone: null,
          user: null,
        };
      }),

    // Legacy custom OTP endpoint retained during the Firebase Phone Auth cutover.
    requestOtp: publicProcedure
      .input(
        z.object({
          phone: z.string().min(8).max(32),
          deviceId: z.string().min(8).max(128),
          allowDeviceTransfer: z.boolean().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        await enforceRateLimit(
          ctx.req,
          ctx.res,
          "auth-request-otp",
          { deviceId: input.deviceId },
          { limit: 5, windowMs: 60 * 60 * 1000 },
        );
        const db = await requireDb();
        const normalized = normalizeBangladeshPhone(input.phone);
        if (!normalized.ok) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: normalized.error,
          });
        }

        // Best-effort cleanup keeps expired OTP material from accumulating.
        await db.delete(phoneOtps).where(lt(phoneOtps.expiresAt, new Date()));

        const requestWindowStart = new Date(Date.now() - OTP_REQUEST_WINDOW_MS);
        const recentOtpRows = await db
          .select({ createdAt: phoneOtps.createdAt })
          .from(phoneOtps)
          .where(
            and(
              eq(phoneOtps.phone, normalized.e164),
              eq(phoneOtps.deviceId, input.deviceId),
              gt(phoneOtps.createdAt, requestWindowStart),
            ),
          )
          .orderBy(desc(phoneOtps.createdAt))
          .limit(5);

        if (
          recentOtpRows[0]?.createdAt &&
          Date.now() - recentOtpRows[0].createdAt.getTime() <
            OTP_REQUEST_COOLDOWN_MS
        ) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: "Please wait before requesting another verification code.",
          });
        }
        if (recentOtpRows.length >= 5) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message:
              "Too many verification code requests. Please try again later.",
          });
        }

        // Strict 1-phone-per-device rule: check existing device binding
        const existingByDevice = await db
          .select()
          .from(elakaUsers)
          .where(eq(elakaUsers.deviceId, input.deviceId))
          .limit(1);

        if (
          existingByDevice.length > 0 &&
          existingByDevice[0]!.phone !== normalized.e164
        ) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `This device is already registered to ${maskBangladeshPhone(existingByDevice[0]!.phone)}. Elaka allows only one phone number per device.`,
          });
        }

        // Strict 1-device-per-phone rule: check if phone belongs to another device
        const existingByPhone = await db
          .select()
          .from(elakaUsers)
          .where(eq(elakaUsers.phone, normalized.e164))
          .limit(1);

        const isDeviceTransfer =
          existingByPhone.length > 0 &&
          existingByPhone[0]!.deviceId !== input.deviceId;

        if (isDeviceTransfer && !input.allowDeviceTransfer) {
          throw new TRPCError({
            code: "CONFLICT",
            message:
              "This phone number is already verified on another device. Switch to Log In to verify via OTP and move your account to this device.",
          });
        }

        const isReturningSameDevice =
          existingByDevice.length > 0 &&
          existingByDevice[0]!.phone === normalized.e164;
        const isExistingAccount = isReturningSameDevice || isDeviceTransfer;

        const code = String(crypto.randomInt(100000, 999999));
        const expiresAt = new Date(Date.now() + 5 * 60 * 1000);

        await db.insert(phoneOtps).values({
          phone: normalized.e164,
          deviceId: input.deviceId,
          code: hashOtpCode(code),
          expiresAt,
        });

        const dispatch = await sendOtpSmsOrPreview(normalized.e164, code);

        return {
          ok: true,
          phone: normalized.e164,
          localPhone: normalized.local,
          maskedPhone: normalized.masked,
          isReturningSameDevice,
          isExistingAccount,
          isDeviceTransfer,
          deliveryMode: dispatch.deliveryMode,
          previewCode: dispatch.previewCode,
        };
      }),

    verifyOtpAndBind: publicProcedure
      .input(
        z.object({
          phone: z.string().min(8).max(32),
          deviceId: z.string().min(8).max(128),
          code: z.string().length(6),
          allowDeviceTransfer: z.boolean().optional(),
          displayName: z.string().trim().min(2).max(60).optional(),
          primaryNeighborhoodId: z.number().int().positive().optional(),
          secondaryNeighborhoodId: z
            .number()
            .int()
            .positive()
            .nullable()
            .optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        await enforceRateLimit(
          ctx.req,
          ctx.res,
          "auth-verify-otp",
          { deviceId: input.deviceId },
          { limit: 12, windowMs: 15 * 60 * 1000 },
        );
        const db = await requireDb();
        const normalized = normalizeBangladeshPhone(input.phone);
        if (!normalized.ok) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: normalized.error,
          });
        }

        const attemptKeys = getInvalidOtpAttemptKeys(
          ctx.req,
          normalized.e164,
          input.deviceId,
        );
        const attemptNow = Date.now();
        if (isInvalidOtpVerificationThrottled(attemptKeys, attemptNow)) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message:
              "Too many invalid verification attempts. Please try again later.",
          });
        }

        const now = new Date();
        const otpRows = await db
          .select()
          .from(phoneOtps)
          .where(
            and(
              eq(phoneOtps.phone, normalized.e164),
              eq(phoneOtps.deviceId, input.deviceId),
              isNull(phoneOtps.consumedAt),
              gt(phoneOtps.expiresAt, now),
            ),
          )
          .orderBy(desc(phoneOtps.id))
          .limit(10);
        const otpRow = otpRows.find((row) =>
          otpCodeMatches(row.code, input.code),
        );

        if (!otpRow) {
          const throttled = recordInvalidOtpVerification(
            attemptKeys,
            attemptNow,
          );
          throw new TRPCError({
            code: throttled ? "TOO_MANY_REQUESTS" : "BAD_REQUEST",
            message: throttled
              ? "Too many invalid verification attempts. Please try again later."
              : "Invalid or expired 6-digit verification code. Please request a new code.",
          });
        }

        clearInvalidOtpVerificationAttempts(attemptKeys);

        // Re-check 1-phone-per-device uniqueness
        const existingByDevice = await db
          .select()
          .from(elakaUsers)
          .where(eq(elakaUsers.deviceId, input.deviceId))
          .limit(1);

        if (
          existingByDevice.length > 0 &&
          existingByDevice[0]!.phone !== normalized.e164
        ) {
          throw new TRPCError({
            code: "CONFLICT",
            message:
              "This device is already bound to a different phone number.",
          });
        }

        const existingByPhone = await db
          .select()
          .from(elakaUsers)
          .where(eq(elakaUsers.phone, normalized.e164))
          .limit(1);

        const isDeviceTransfer =
          existingByPhone.length > 0 &&
          existingByPhone[0]!.deviceId !== input.deviceId;

        if (isDeviceTransfer && !input.allowDeviceTransfer) {
          throw new TRPCError({
            code: "CONFLICT",
            message:
              "This phone number is already verified on another device. Use Log In to move your account to this device.",
          });
        }

        const allNb = await db.select().from(neighborhoods);
        const nbMap = new Map(allNb.map((n) => [n.id, n]));

        let userRecord: ElakaUser;

        if (existingByDevice.length > 0) {
          userRecord = existingByDevice[0]!;
        } else if (isDeviceTransfer && existingByPhone.length > 0) {
          // Transfer single-device lock to this newly verified device & revoke all old device sessions
          const existingUser = existingByPhone[0]!;
          await db
            .delete(elakaSessions)
            .where(eq(elakaSessions.userId, existingUser.id));
          await db
            .update(elakaUsers)
            .set({ deviceId: input.deviceId })
            .where(eq(elakaUsers.id, existingUser.id));
          userRecord = {
            ...existingUser,
            deviceId: input.deviceId,
          };
        } else {
          const primaryId = input.primaryNeighborhoodId ?? allNb[0]!.id;
          const primaryNb = nbMap.get(primaryId);
          if (!primaryNb) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Selected primary neighborhood not found.",
            });
          }

          let secondaryId: number | null =
            input.secondaryNeighborhoodId ?? null;
          if (secondaryId !== null) {
            const secNb = nbMap.get(secondaryId);
            if (!secNb) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: "Selected nearby neighborhood not found.",
              });
            }
            const check = isEligibleSecondaryNeighborhood(primaryNb, secNb);
            if (!check.eligible) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: `Your second neighborhood must be within ${MAX_SECONDARY_NEIGHBORHOOD_KM} km of ${primaryNb.nameEn}.`,
              });
            }
          }

          const palette = [
            "#2C99D6",
            "#EB2F33",
            "#1E7CB3",
            "#0F766E",
            "#D97706",
          ];
          const avatarColor = palette[crypto.randomInt(0, palette.length)]!;

          const [inserted] = await db
            .insert(elakaUsers)
            .values({
              publicUserId: await generatePublicUserId(db),
              phone: normalized.e164,
              deviceId: input.deviceId,
              displayName:
                input.displayName?.trim() ||
                `Neighbor ${normalized.e164.slice(-4)}`,
              avatarColor,
              trustScoreTenths: 365,
              primaryNeighborhoodId: primaryId,
              secondaryNeighborhoodId: secondaryId,
              activeScope: secondaryId ? "both" : "primary",
            })
            .$returningId();

          const createdRows = await db
            .select()
            .from(elakaUsers)
            .where(eq(elakaUsers.id, inserted!.id))
            .limit(1);
          userRecord = createdRows[0]!;
        }

        // Consume OTP atomically. A concurrent verifier can observe the same
        // candidate, but only the first conditional update may claim it.
        const consumed = await db
          .update(phoneOtps)
          .set({ consumedAt: now })
          .where(
            and(
              eq(phoneOtps.id, otpRow.id),
              isNull(phoneOtps.consumedAt),
              gt(phoneOtps.expiresAt, now),
            ),
          );
        const affectedRows = (consumed as unknown as { affectedRows: number })
          .affectedRows;
        if (affectedRows !== 1) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "Invalid or expired 6-digit verification code. Please request a new code.",
          });
        }

        // Issue durable device session token (365 days)
        const token = crypto.randomBytes(32).toString("hex");
        const tokenHash = hashElakaSessionToken(token);
        const sessionExpires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
        await db.insert(elakaSessions).values({
          tokenHash,
          userId: userRecord.id,
          deviceId: input.deviceId,
          expiresAt: sessionExpires,
        });

        // Browsers keep the durable token in an HttpOnly cookie. Native clients
        // continue to receive the token and store it in Expo SecureStore.
        if (typeof ctx.res.cookie === "function") {
          ctx.res.cookie(
            getElakaSessionCookieName(ctx.req),
            token,
            getElakaSessionCookieOptions(ctx.req),
          );
        }

        return {
          token,
          user: hydrateUserProfile(userRecord, nbMap),
        };
      }),

    logout: publicProcedure.mutation(async ({ ctx }) => {
      const rawToken = ctx.elakaSessionToken?.trim();
      if (!rawToken) return { success: true as const };
      const db = await requireDb();
      await db
        .delete(elakaSessions)
        .where(eq(elakaSessions.tokenHash, hashElakaSessionToken(rawToken)));
      // Legacy rows are normally migrated by context resolution, but this keeps
      // logout revocation safe if migration happened between the two requests.
      await db.delete(elakaSessions).where(eq(elakaSessions.token, rawToken));
      if (typeof ctx.res.clearCookie === "function") {
        ctx.res.clearCookie(getElakaSessionCookieName(ctx.req), {
          ...getElakaSessionCookieOptions(ctx.req),
          maxAge: -1,
        });
      }
      return { success: true as const };
    }),

    me: elakaProtectedProcedure.query(async ({ ctx }) => {
      const db = await requireDb();
      const allNb = await db.select().from(neighborhoods);
      const nbMap = new Map(allNb.map((n) => [n.id, n]));
      return hydrateUserProfile(ctx.elakaUser, nbMap);
    }),

    updateProfile: elakaProtectedProcedure
      .input(z.object({ displayName: z.string().trim().min(2).max(60) }))
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        await db
          .update(elakaUsers)
          .set({ displayName: input.displayName })
          .where(eq(elakaUsers.id, ctx.elakaUser.id));

        const updated = await db
          .select()
          .from(elakaUsers)
          .where(eq(elakaUsers.id, ctx.elakaUser.id))
          .limit(1);
        const allNb = await db.select().from(neighborhoods);
        return hydrateUserProfile(
          updated[0]!,
          new Map(allNb.map((n) => [n.id, n])),
        );
      }),

    deleteAccount: elakaProtectedProcedure.mutation(async ({ ctx }) => {
      const db = await requireDb();
      const uid = ctx.elakaUser.id;

      const ownedMediaKeys = new Set<string>();
      await db.transaction(async (tx) => {
        const ownedListingRows = await tx
          .select({ id: listings.id, imageUrl: listings.imageUrl })
          .from(listings)
          .where(eq(listings.sellerId, uid));
        const listingIds = ownedListingRows.map((row) => row.id);
        for (const row of ownedListingRows) {
          const key = getOwnedElakaMediaKey(row.imageUrl, uid);
          if (key) ownedMediaKeys.add(key);
        }

        const ownedPostRows = await tx
          .select({ id: communityPosts.id, imageUrl: communityPosts.imageUrl })
          .from(communityPosts)
          .where(eq(communityPosts.authorId, uid));
        const postIds = ownedPostRows.map((row) => row.id);
        for (const row of ownedPostRows) {
          const key = getOwnedElakaMediaKey(row.imageUrl, uid);
          if (key) ownedMediaKeys.add(key);
        }

        const ownedThreadRows = await tx
          .select({ id: chatThreads.id })
          .from(chatThreads)
          .where(
            or(eq(chatThreads.buyerId, uid), eq(chatThreads.sellerId, uid)),
          );
        const threadIds = ownedThreadRows.map((row) => row.id);
        if (threadIds.length) {
          const ownedMessageRows = await tx
            .select({ imageUrl: chatMessages.imageUrl })
            .from(chatMessages)
            .where(inArray(chatMessages.threadId, threadIds));
          for (const row of ownedMessageRows) {
            const key = getOwnedElakaMediaKey(row.imageUrl, uid);
            if (key) ownedMediaKeys.add(key);
          }
          await tx
            .delete(userReports)
            .where(
              and(
                eq(userReports.targetType, "chat"),
                inArray(userReports.targetId, threadIds),
              ),
            );
          await tx
            .delete(chatMessages)
            .where(inArray(chatMessages.threadId, threadIds));
          await tx
            .delete(chatThreads)
            .where(inArray(chatThreads.id, threadIds));
        }

        if (listingIds.length) {
          await tx
            .delete(userReports)
            .where(
              and(
                eq(userReports.targetType, "listing"),
                inArray(userReports.targetId, listingIds),
              ),
            );
          await tx
            .delete(listingFavorites)
            .where(inArray(listingFavorites.listingId, listingIds));
        }
        if (postIds.length) {
          await tx
            .delete(userReports)
            .where(
              and(
                eq(userReports.targetType, "post"),
                inArray(userReports.targetId, postIds),
              ),
            );
          await tx
            .delete(communityLikes)
            .where(inArray(communityLikes.postId, postIds));
          await tx
            .delete(communityComments)
            .where(inArray(communityComments.postId, postIds));
        }

        await tx
          .delete(chatRequests)
          .where(
            or(
              eq(chatRequests.requesterId, uid),
              eq(chatRequests.recipientId, uid),
            ),
          );
        await tx
          .delete(userBlocks)
          .where(
            or(eq(userBlocks.blockerId, uid), eq(userBlocks.blockedId, uid)),
          );
        await tx
          .delete(userReports)
          .where(
            or(
              eq(userReports.reporterId, uid),
              and(
                eq(userReports.targetType, "user"),
                eq(userReports.targetId, uid),
              ),
            ),
          );
        await tx
          .delete(listingFavorites)
          .where(eq(listingFavorites.userId, uid));
        await tx.delete(communityLikes).where(eq(communityLikes.userId, uid));
        await tx
          .delete(communityComments)
          .where(eq(communityComments.authorId, uid));
        await tx.delete(communityPosts).where(eq(communityPosts.authorId, uid));
        await tx.delete(listings).where(eq(listings.sellerId, uid));
        await tx.delete(localPlaces).where(eq(localPlaces.addedByUserId, uid));
        await tx.delete(elakaSessions).where(eq(elakaSessions.userId, uid));
        await tx
          .delete(phoneOtps)
          .where(eq(phoneOtps.deviceId, ctx.elakaUser.deviceId));
        await tx.delete(elakaUsers).where(eq(elakaUsers.id, uid));
      });

      let mediaDeleteFailures = 0;
      for (const key of ownedMediaKeys) {
        try {
          if (!(await storageDelete(key))) mediaDeleteFailures += 1;
        } catch {
          mediaDeleteFailures += 1;
        }
      }
      if (typeof ctx.res.clearCookie === "function") {
        ctx.res.clearCookie(getElakaSessionCookieName(ctx.req), {
          ...getElakaSessionCookieOptions(ctx.req),
          maxAge: -1,
        });
      }
      return {
        deleted: true as const,
        mediaDeleteAttempts: ownedMediaKeys.size,
        mediaDeleteFailures,
      };
    }),
  }),

  neighborhoods: router({
    list: publicProcedure
      .input(z.object({ search: z.string().optional() }).optional())
      .query(async ({ input }) => {
        const db = await requireDb();
        const rows = await db.select().from(neighborhoods);
        const q = input?.search?.trim().toLowerCase();
        if (!q) return rows;
        return rows.filter(
          (n) =>
            n.nameEn.toLowerCase().includes(q) ||
            n.nameBn.includes(q) ||
            n.city.toLowerCase().includes(q) ||
            n.zone.toLowerCase().includes(q),
        );
      }),

    nearbyOptions: publicProcedure
      .input(z.object({ primaryNeighborhoodId: z.number().int().positive() }))
      .query(async ({ input }) => {
        const db = await requireDb();
        const rows = await db.select().from(neighborhoods);
        const primary = rows.find((n) => n.id === input.primaryNeighborhoodId);
        if (!primary) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Primary neighborhood not found.",
          });
        }

        return rows
          .filter((n) => n.id !== primary.id)
          .map((n) => {
            const check = isEligibleSecondaryNeighborhood(primary, n);
            return {
              ...n,
              distanceKm: check.distanceKm,
              eligible: check.eligible,
            };
          })
          .filter((n) => n.eligible)
          .sort((a, b) => a.distanceKm - b.distanceKm);
      }),

    nearest: publicProcedure
      .input(
        z.object({
          lat: z.number().min(-90).max(90),
          lng: z.number().min(-180).max(180),
          skipExternalGeocode: z.boolean().optional(),
        }),
      )
      .query(async ({ input }) => {
        const db = await requireDb();
        const rows = await db.select().from(neighborhoods);
        const ranked = rows
          .map((n) => ({
            ...n,
            distanceKm: haversineDistanceKm(input.lat, input.lng, n.lat, n.lng),
          }))
          .sort((a, b) => a.distanceKm - b.distanceKm);

        const nearest = ranked[0] ?? null;
        const isInBangladesh =
          input.lat >= 20.5 &&
          input.lat <= 26.7 &&
          input.lng >= 88.0 &&
          input.lng <= 92.8;
        const within8km = nearest
          ? ranked
              .filter((n) => n.id !== nearest.id)
              .filter(
                (n) =>
                  haversineDistanceKm(nearest.lat, nearest.lng, n.lat, n.lng) <=
                  MAX_SECONDARY_NEIGHBORHOOD_KM,
              )
          : [];

        const detectedAreaLabel = input.skipExternalGeocode
          ? null
          : await reverseGeocodeAreaLabel(input.lat, input.lng);

        return {
          nearest,
          within8km,
          isInBangladesh,
          detectedAreaLabel:
            detectedAreaLabel ??
            (nearest && nearest.distanceKm <= 15
              ? `${nearest.nameEn}, ${nearest.city}`
              : `${input.lat.toFixed(4)}, ${input.lng.toFixed(4)}`),
        };
      }),

    update: elakaProtectedProcedure
      .input(
        z.object({
          primaryNeighborhoodId: z.number().int().positive(),
          secondaryNeighborhoodId: z.number().int().positive().nullable(),
          activeScope: z.enum(["primary", "secondary", "both"]),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const allNb = await db.select().from(neighborhoods);
        const nbMap = new Map(allNb.map((n) => [n.id, n]));

        const primary = nbMap.get(input.primaryNeighborhoodId);
        if (!primary) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Primary neighborhood not found.",
          });
        }

        if (input.secondaryNeighborhoodId !== null) {
          const secondary = nbMap.get(input.secondaryNeighborhoodId);
          if (!secondary) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Secondary neighborhood not found.",
            });
          }
          const check = isEligibleSecondaryNeighborhood(primary, secondary);
          if (!check.eligible) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `Please pick a nearby neighborhood within ${MAX_SECONDARY_NEIGHBORHOOD_KM} km of ${primary.nameEn}.`,
            });
          }
        }

        const effectiveScope =
          input.secondaryNeighborhoodId === null &&
          input.activeScope !== "primary"
            ? "primary"
            : input.activeScope;

        await db
          .update(elakaUsers)
          .set({
            primaryNeighborhoodId: input.primaryNeighborhoodId,
            secondaryNeighborhoodId: input.secondaryNeighborhoodId,
            activeScope: effectiveScope,
          })
          .where(eq(elakaUsers.id, ctx.elakaUser.id));

        const updated = await db
          .select()
          .from(elakaUsers)
          .where(eq(elakaUsers.id, ctx.elakaUser.id))
          .limit(1);

        return hydrateUserProfile(updated[0]!, nbMap);
      }),
  }),

  media: router({
    uploadImage: elakaProtectedProcedure
      .input(
        z.object({
          base64Data: z.string().min(20),
          contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
          fileName: z.string().max(120).optional(),
          maxBytes: z
            .number()
            .int()
            .min(100_000)
            .max(5 * 1024 * 1024)
            .optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        await enforceRateLimit(
          ctx.req,
          ctx.res,
          "media-upload",
          { userId: ctx.elakaUser.id, deviceId: ctx.elakaUser.deviceId },
          { limit: 20, windowMs: 60 * 60 * 1000 },
        );
        const cleanBase64 = input.base64Data.replace(
          /^data:image\/\w+;base64,/,
          "",
        );
        const buffer = Buffer.from(cleanBase64, "base64");
        const maxBytes = input.maxBytes ?? 5 * 1024 * 1024;
        if (buffer.byteLength > maxBytes) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              maxBytes < 1024 * 1024
                ? `Compressed image must be ${(maxBytes / 1024).toFixed(0)} KB or smaller.`
                : "Image must be 5 MB or smaller.",
          });
        }
        const ext =
          input.contentType === "image/png"
            ? "png"
            : input.contentType === "image/webp"
              ? "webp"
              : "jpg";
        const key = `public/elaka/user_${ctx.elakaUser.id}_${Date.now()}.${ext}`;
        const uploaded = await storagePut(key, buffer, input.contentType);
        return { url: uploaded.url };
      }),
  }),

  listings: router({
    feed: elakaProtectedProcedure
      .input(
        z
          .object({
            scope: z.enum(["primary", "secondary", "both"]).optional(),
            limit: z.number().int().min(1).max(100).default(50),
            category: z.string().optional(),
            search: z.string().optional(),
            maxPrice: z.number().int().positive().optional(),
            freeOnly: z.boolean().optional(),
            mineOnly: z.boolean().optional(),
            savedOnly: z.boolean().optional(),
          })
          .optional(),
      )
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        const allNb = await db.select().from(neighborhoods);
        const nbMap = new Map(allNb.map((n) => [n.id, n]));
        const originNb =
          nbMap.get(ctx.elakaUser.primaryNeighborhoodId) ?? allNb[0]!;

        const allUsers = await db.select().from(elakaUsers);
        const userMap = new Map(allUsers.map((u) => [u.id, u]));

        const myFavs = await db
          .select()
          .from(listingFavorites)
          .where(eq(listingFavorites.userId, ctx.elakaUser.id));
        const myFavSet = new Set(myFavs.map((f) => f.listingId));

        const allFavCounts = await db
          .select({
            listingId: listingFavorites.listingId,
            count: sql<number>`count(*)`,
          })
          .from(listingFavorites)
          .groupBy(listingFavorites.listingId);
        const favCountMap = new Map(
          allFavCounts.map((r) => [r.listingId, Number(r.count)]),
        );

        const allChatCounts = await db
          .select({
            listingId: chatThreads.listingId,
            count: sql<number>`count(*)`,
          })
          .from(chatThreads)
          .where(sql`${chatThreads.listingId} is not null`)
          .groupBy(chatThreads.listingId);
        const chatCountMap = new Map(
          allChatCounts.map((r) => [r.listingId, Number(r.count)]),
        );

        const targetIds = getTargetNeighborhoodIds(ctx.elakaUser, input?.scope);

        const blockedSellerIds = new Set(
          (
            await db
              .select({
                blockerId: userBlocks.blockerId,
                blockedId: userBlocks.blockedId,
              })
              .from(userBlocks)
              .where(
                or(
                  eq(userBlocks.blockerId, ctx.elakaUser.id),
                  eq(userBlocks.blockedId, ctx.elakaUser.id),
                ),
              )
          ).flatMap((b) =>
            b.blockerId === ctx.elakaUser.id ? [b.blockedId] : [b.blockerId],
          ),
        );
        const conditions = [];
        if (input?.mineOnly)
          conditions.push(eq(listings.sellerId, ctx.elakaUser.id));
        else if (input?.savedOnly)
          conditions.push(
            sql`exists (select 1 from listing_favorites lf where lf.listingId = ${listings.id} and lf.userId = ${ctx.elakaUser.id})`,
          );
        else conditions.push(inArray(listings.neighborhoodId, targetIds));
        if (!input?.mineOnly && !input?.savedOnly && blockedSellerIds.size)
          conditions.push(
            sql`not (${inArray(listings.sellerId, [...blockedSellerIds])})`,
          );
        if (input?.category && input.category !== "all") {
          conditions.push(
            input.category === "free"
              ? sql`(${listings.isFree} = true or ${listings.category} = 'free')`
              : eq(listings.category, input.category),
          );
        }
        if (input?.freeOnly) conditions.push(eq(listings.isFree, true));
        if (input?.maxPrice)
          conditions.push(sql`${listings.priceBdt} <= ${input.maxPrice}`);
        if (input?.search?.trim()) {
          const q = `%${input.search.trim()}%`;
          conditions.push(
            sql`(${listings.title} like ${q} or ${listings.description} like ${q} or ${listings.meetupLandmark} like ${q})`,
          );
        }
        const rows = await db
          .select()
          .from(listings)
          .where(and(...conditions))
          .orderBy(desc(listings.createdAt), desc(listings.id))
          .limit(
            Math.min(
              input?.limit ?? DEFAULT_FEED_PAGE_SIZE,
              MAX_FEED_PAGE_SIZE,
            ),
          );

        return rows.map((item) => {
          const itemNb = nbMap.get(item.neighborhoodId);
          const seller = userMap.get(item.sellerId);
          const distanceKm = itemNb
            ? haversineDistanceKm(
                originNb.lat,
                originNb.lng,
                itemNb.lat,
                itemNb.lng,
              )
            : 0.5;
          const isInConnectedArea = targetIds.includes(item.neighborhoodId);

          return {
            ...item,
            neighborhoodNameEn: itemNb?.nameEn ?? "Dhaka",
            neighborhoodNameBn: itemNb?.nameBn ?? "ঢাকা",
            distanceKm,
            isInConnectedArea,
            sellerName: seller?.displayName ?? "Verified Neighbor",
            sellerTrustTenths: seller?.trustScoreTenths ?? 365,
            sellerAvatarColor: seller?.avatarColor ?? "#2C99D6",
            favoritesCount: favCountMap.get(item.id) ?? 0,
            chatsCount: chatCountMap.get(item.id) ?? 0,
            isFavorited: myFavSet.has(item.id),
          };
        });
      }),

    byId: elakaProtectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        const rows = await db
          .select()
          .from(listings)
          .where(eq(listings.id, input.id))
          .limit(1);
        if (rows.length === 0) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Listing not found.",
          });
        }
        const item = rows[0]!;
        if (
          item.sellerId !== ctx.elakaUser.id &&
          (await hasUserBlock(db, ctx.elakaUser.id, item.sellerId))
        ) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Listing not found.",
          });
        }

        // Increment view count softly
        await db
          .update(listings)
          .set({ viewsCount: item.viewsCount + 1 })
          .where(eq(listings.id, item.id));

        const allNb = await db.select().from(neighborhoods);
        const nbMap = new Map(allNb.map((n) => [n.id, n]));
        const originNb =
          nbMap.get(ctx.elakaUser.primaryNeighborhoodId) ?? allNb[0]!;
        const itemNb = nbMap.get(item.neighborhoodId);

        const sellerRows = await db
          .select()
          .from(elakaUsers)
          .where(eq(elakaUsers.id, item.sellerId))
          .limit(1);
        const seller = sellerRows[0];

        const favRows = await db
          .select()
          .from(listingFavorites)
          .where(eq(listingFavorites.listingId, item.id));
        const isFavorited = favRows.some((f) => f.userId === ctx.elakaUser.id);

        const existingThread = await db
          .select()
          .from(chatThreads)
          .where(
            and(
              eq(chatThreads.listingId, item.id),
              eq(chatThreads.buyerId, ctx.elakaUser.id),
            ),
          )
          .limit(1);

        return {
          ...item,
          viewsCount: item.viewsCount + 1,
          neighborhoodNameEn: itemNb?.nameEn ?? "Dhaka",
          neighborhoodNameBn: itemNb?.nameBn ?? "ঢাকা",
          distanceKm: itemNb
            ? haversineDistanceKm(
                originNb.lat,
                originNb.lng,
                itemNb.lat,
                itemNb.lng,
              )
            : 0.4,
          seller: seller
            ? {
                id: seller.id,
                displayName: seller.displayName,
                avatarColor: seller.avatarColor,
                trustScoreTenths: seller.trustScoreTenths,
                verifiedAt: seller.verifiedAt,
              }
            : null,
          favoritesCount: favRows.length,
          isFavorited,
          isOwner: item.sellerId === ctx.elakaUser.id,
          existingThreadId: existingThread[0]?.id ?? null,
        };
      }),

    create: elakaProtectedProcedure
      .input(
        z.object({
          title: z.string().trim().min(3).max(160),
          description: z.string().trim().min(8).max(2000),
          category: z.string().min(2).max(40),
          priceBdt: z.number().int().min(0).max(50_000_000),
          isFree: z.boolean().default(false),
          isNegotiable: z.boolean().default(true),
          condition: z.enum(["like_new", "good", "fair"]).default("good"),
          neighborhoodId: z.number().int().positive(),
          meetupLandmark: z.string().trim().min(2).max(160),
          imageUrl: z.string().max(512).nullable().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        await enforceRateLimit(
          ctx.req,
          ctx.res,
          "listing-create",
          { userId: ctx.elakaUser.id, deviceId: ctx.elakaUser.deviceId },
          { limit: 10, windowMs: 60 * 60 * 1000 },
        );
        const db = await requireDb();
        requireOwnedElakaMediaUrl(input.imageUrl, ctx.elakaUser.id);
        requireConnectedNeighborhood(ctx.elakaUser, input.neighborhoodId);

        const effectivePrice = input.isFree ? 0 : input.priceBdt;
        const [inserted] = await db
          .insert(listings)
          .values({
            sellerId: ctx.elakaUser.id,
            neighborhoodId: input.neighborhoodId,
            title: input.title,
            description: input.description,
            category: input.isFree ? "free" : input.category,
            priceBdt: effectivePrice,
            isFree: input.isFree,
            isNegotiable: input.isFree ? false : input.isNegotiable,
            condition: input.condition,
            status: "available",
            imageUrl: input.imageUrl ?? null,
            meetupLandmark: input.meetupLandmark,
          })
          .$returningId();

        // Reward active verified posting with +0.1° trust score
        await db
          .update(elakaUsers)
          .set({
            trustScoreTenths: Math.min(999, ctx.elakaUser.trustScoreTenths + 1),
          })
          .where(eq(elakaUsers.id, ctx.elakaUser.id));

        return { id: inserted!.id };
      }),

    updateStatus: elakaProtectedProcedure
      .input(
        z.object({
          id: z.number().int().positive(),
          status: z.enum(["available", "reserved", "sold"]),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const rows = await db
          .select()
          .from(listings)
          .where(eq(listings.id, input.id))
          .limit(1);
        if (rows.length === 0) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Listing not found.",
          });
        }
        if (rows[0]!.sellerId !== ctx.elakaUser.id) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Only the seller can update status.",
          });
        }

        await db
          .update(listings)
          .set({ status: input.status })
          .where(eq(listings.id, input.id));

        if (input.status === "sold" && rows[0]!.status !== "sold") {
          await db
            .update(elakaUsers)
            .set({
              trustScoreTenths: Math.min(
                999,
                ctx.elakaUser.trustScoreTenths + 3,
              ),
            })
            .where(eq(elakaUsers.id, ctx.elakaUser.id));
        }

        return { ok: true, status: input.status };
      }),

    delete: elakaProtectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const rows = await db
          .select()
          .from(listings)
          .where(eq(listings.id, input.id))
          .limit(1);
        if (rows.length === 0) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Listing not found.",
          });
        }
        if (rows[0]!.sellerId !== ctx.elakaUser.id) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Only the seller can delete this listing.",
          });
        }
        await db
          .delete(listingFavorites)
          .where(eq(listingFavorites.listingId, input.id));
        await db.delete(listings).where(eq(listings.id, input.id));
        return { ok: true };
      }),

    toggleFavorite: elakaProtectedProcedure
      .input(z.object({ listingId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const existing = await db
          .select()
          .from(listingFavorites)
          .where(
            and(
              eq(listingFavorites.userId, ctx.elakaUser.id),
              eq(listingFavorites.listingId, input.listingId),
            ),
          )
          .limit(1);

        if (existing.length > 0) {
          await db
            .delete(listingFavorites)
            .where(eq(listingFavorites.id, existing[0]!.id));
          return { isFavorited: false };
        }

        await db.insert(listingFavorites).values({
          userId: ctx.elakaUser.id,
          listingId: input.listingId,
        });
        return { isFavorited: true };
      }),
  }),

  community: router({
    feed: elakaProtectedProcedure
      .input(
        z
          .object({
            scope: z.enum(["primary", "secondary", "both"]).optional(),
            limit: z.number().int().min(1).max(100).default(50),
            topic: z.string().optional(),
            mineOnly: z.boolean().optional(),
          })
          .optional(),
      )
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        const allNb = await db.select().from(neighborhoods);
        const nbMap = new Map(allNb.map((n) => [n.id, n]));
        const originNb =
          nbMap.get(ctx.elakaUser.primaryNeighborhoodId) ?? allNb[0]!;

        const allUsers = await db.select().from(elakaUsers);
        const userMap = new Map(allUsers.map((u) => [u.id, u]));

        const myLikes = await db
          .select()
          .from(communityLikes)
          .where(eq(communityLikes.userId, ctx.elakaUser.id));
        const myLikeSet = new Set(myLikes.map((l) => l.postId));

        const likeCounts = await db
          .select({
            postId: communityLikes.postId,
            count: sql<number>`count(*)`,
          })
          .from(communityLikes)
          .groupBy(communityLikes.postId);
        const likeMap = new Map(
          likeCounts.map((r) => [r.postId, Number(r.count)]),
        );

        const commentCounts = await db
          .select({
            postId: communityComments.postId,
            count: sql<number>`count(*)`,
          })
          .from(communityComments)
          .groupBy(communityComments.postId);
        const commentMap = new Map(
          commentCounts.map((r) => [r.postId, Number(r.count)]),
        );

        const targetIds = getTargetNeighborhoodIds(ctx.elakaUser, input?.scope);
        const blockedAuthorIds = new Set(
          (
            await db
              .select({
                blockerId: userBlocks.blockerId,
                blockedId: userBlocks.blockedId,
              })
              .from(userBlocks)
              .where(
                or(
                  eq(userBlocks.blockerId, ctx.elakaUser.id),
                  eq(userBlocks.blockedId, ctx.elakaUser.id),
                ),
              )
          ).flatMap((b) =>
            b.blockerId === ctx.elakaUser.id ? [b.blockedId] : [b.blockerId],
          ),
        );
        const conditions = [
          input?.mineOnly
            ? eq(communityPosts.authorId, ctx.elakaUser.id)
            : inArray(communityPosts.neighborhoodId, targetIds),
        ];
        if (!input?.mineOnly && blockedAuthorIds.size)
          conditions.push(
            sql`not (${inArray(communityPosts.authorId, [...blockedAuthorIds])})`,
          );
        if (input?.topic && input.topic !== "all")
          conditions.push(eq(communityPosts.topic, input.topic));
        const rows = await db
          .select()
          .from(communityPosts)
          .where(and(...conditions))
          .orderBy(desc(communityPosts.createdAt), desc(communityPosts.id))
          .limit(
            Math.min(
              input?.limit ?? DEFAULT_FEED_PAGE_SIZE,
              MAX_FEED_PAGE_SIZE,
            ),
          );

        return rows.map((p) => {
          const nb = nbMap.get(p.neighborhoodId);
          const author = userMap.get(p.authorId);
          return {
            ...p,
            neighborhoodNameEn: nb?.nameEn ?? "Dhaka",
            neighborhoodNameBn: nb?.nameBn ?? "ঢাকা",
            distanceKm: nb
              ? haversineDistanceKm(originNb.lat, originNb.lng, nb.lat, nb.lng)
              : 0.4,
            authorName: author?.displayName ?? "Neighbor",
            authorAvatarColor: author?.avatarColor ?? "#2C99D6",
            authorTrustTenths: author?.trustScoreTenths ?? 365,
            likesCount: likeMap.get(p.id) ?? 0,
            commentsCount: commentMap.get(p.id) ?? 0,
            isLiked: myLikeSet.has(p.id),
          };
        });
      }),

    byId: elakaProtectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        const rows = await db
          .select()
          .from(communityPosts)
          .where(eq(communityPosts.id, input.id))
          .limit(1);
        if (rows.length === 0) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Community post not found.",
          });
        }
        const post = rows[0]!;
        if (
          post.authorId !== ctx.elakaUser.id &&
          (await hasUserBlock(db, ctx.elakaUser.id, post.authorId))
        ) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Community post not found.",
          });
        }
        const allNb = await db.select().from(neighborhoods);
        const nbMap = new Map(allNb.map((n) => [n.id, n]));
        const originNb =
          nbMap.get(ctx.elakaUser.primaryNeighborhoodId) ?? allNb[0]!;
        const nb = nbMap.get(post.neighborhoodId);

        const allUsers = await db.select().from(elakaUsers);
        const userMap = new Map(allUsers.map((u) => [u.id, u]));
        const author = userMap.get(post.authorId);

        const likes = await db
          .select()
          .from(communityLikes)
          .where(eq(communityLikes.postId, post.id));

        const comments = await db
          .select()
          .from(communityComments)
          .where(eq(communityComments.postId, post.id))
          .orderBy(communityComments.createdAt);

        return {
          ...post,
          neighborhoodNameEn: nb?.nameEn ?? "Dhaka",
          neighborhoodNameBn: nb?.nameBn ?? "ঢাকা",
          distanceKm: nb
            ? haversineDistanceKm(originNb.lat, originNb.lng, nb.lat, nb.lng)
            : 0.4,
          authorName: author?.displayName ?? "Neighbor",
          authorAvatarColor: author?.avatarColor ?? "#2C99D6",
          authorTrustTenths: author?.trustScoreTenths ?? 365,
          likesCount: likes.length,
          isLiked: likes.some((l) => l.userId === ctx.elakaUser.id),
          comments: comments.map((c) => {
            const cAuthor = userMap.get(c.authorId);
            return {
              ...c,
              authorName: cAuthor?.displayName ?? "Neighbor",
              authorAvatarColor: cAuthor?.avatarColor ?? "#2C99D6",
              authorTrustTenths: cAuthor?.trustScoreTenths ?? 365,
            };
          }),
        };
      }),

    create: elakaProtectedProcedure
      .input(
        z.object({
          topic: z.string().min(2).max(40),
          title: z.string().trim().min(3).max(160),
          body: z.string().trim().min(6).max(2000),
          neighborhoodId: z.number().int().positive(),
          imageUrl: z.string().max(512).nullable().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        await enforceRateLimit(
          ctx.req,
          ctx.res,
          "community-create",
          { userId: ctx.elakaUser.id, deviceId: ctx.elakaUser.deviceId },
          { limit: 10, windowMs: 60 * 60 * 1000 },
        );
        const db = await requireDb();
        requireOwnedElakaMediaUrl(input.imageUrl, ctx.elakaUser.id);
        requireConnectedNeighborhood(ctx.elakaUser, input.neighborhoodId);
        const [inserted] = await db
          .insert(communityPosts)
          .values({
            authorId: ctx.elakaUser.id,
            neighborhoodId: input.neighborhoodId,
            topic: input.topic,
            title: input.title,
            body: input.body,
            imageUrl: input.imageUrl ?? null,
          })
          .$returningId();

        let unlockedFirstBadge = false;
        if (!ctx.elakaUser.firstBadgeUnlocked) {
          unlockedFirstBadge = true;
          await db
            .update(elakaUsers)
            .set({
              firstBadgeUnlocked: true,
              trustScoreTenths: Math.min(
                999,
                ctx.elakaUser.trustScoreTenths + 2,
              ),
            })
            .where(eq(elakaUsers.id, ctx.elakaUser.id));
        }

        return { id: inserted!.id, unlockedFirstBadge };
      }),

    toggleLike: elakaProtectedProcedure
      .input(z.object({ postId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const existing = await db
          .select()
          .from(communityLikes)
          .where(
            and(
              eq(communityLikes.userId, ctx.elakaUser.id),
              eq(communityLikes.postId, input.postId),
            ),
          )
          .limit(1);

        if (existing.length > 0) {
          await db
            .delete(communityLikes)
            .where(eq(communityLikes.id, existing[0]!.id));
          return { isLiked: false };
        }
        await db.insert(communityLikes).values({
          userId: ctx.elakaUser.id,
          postId: input.postId,
        });
        return { isLiked: true };
      }),

    addComment: elakaProtectedProcedure
      .input(
        z.object({
          postId: z.number().int().positive(),
          body: z.string().trim().min(1).max(1000),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const [inserted] = await db
          .insert(communityComments)
          .values({
            postId: input.postId,
            authorId: ctx.elakaUser.id,
            body: input.body,
          })
          .$returningId();

        let unlockedFirstBadge = false;
        if (!ctx.elakaUser.firstBadgeUnlocked) {
          unlockedFirstBadge = true;
          await db
            .update(elakaUsers)
            .set({
              firstBadgeUnlocked: true,
              trustScoreTenths: Math.min(
                999,
                ctx.elakaUser.trustScoreTenths + 2,
              ),
            })
            .where(eq(elakaUsers.id, ctx.elakaUser.id));
        }

        return { id: inserted!.id, unlockedFirstBadge };
      }),
  }),

  places: router({
    mapConfig: publicProcedure.query(() => ({
      jsApiUrl: getBrowserGoogleMapsJsUrl(),
    })),

    list: elakaProtectedProcedure
      .input(
        z
          .object({
            scope: z.enum(["primary", "secondary", "both"]).optional(),
            category: z.string().optional(),
            userLat: z.number().min(-90).max(90).optional(),
            userLng: z.number().min(-180).max(180).optional(),
          })
          .optional(),
      )
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        const allNb = await db.select().from(neighborhoods);
        const nbMap = new Map(allNb.map((n) => [n.id, n]));
        const originNb =
          nbMap.get(ctx.elakaUser.primaryNeighborhoodId) ?? allNb[0]!;
        const refLat = input?.userLat ?? originNb.lat;
        const refLng = input?.userLng ?? originNb.lng;
        const targetIds = getTargetNeighborhoodIds(ctx.elakaUser, input?.scope);

        const conditions = [inArray(localPlaces.neighborhoodId, targetIds)];
        if (input?.category && input.category !== "all")
          conditions.push(eq(localPlaces.category, input.category));
        const rows = await db
          .select()
          .from(localPlaces)
          .where(and(...conditions))
          .orderBy(localPlaces.createdAt, localPlaces.id)
          .limit(MAX_FEED_PAGE_SIZE);

        return rows
          .map((p) => {
            const nb = nbMap.get(p.neighborhoodId);
            const distanceKm = haversineDistanceKm(
              refLat,
              refLng,
              p.lat,
              p.lng,
            );
            return {
              ...p,
              neighborhoodNameEn: nb?.nameEn ?? "Dhaka",
              neighborhoodNameBn: nb?.nameBn ?? "ঢাকা",
              distanceKm,
              source: "elaka_spot" as const,
            };
          })
          .sort((a, b) => a.distanceKm - b.distanceKm);
      }),

    discoverNearby: elakaProtectedProcedure
      .input(
        z.object({
          lat: z.number().min(-90).max(90).optional(),
          lng: z.number().min(-180).max(180).optional(),
          useLiveCoords: z.boolean().default(true),
          scope: z.enum(["primary", "secondary", "both"]).optional(),
          category: z.string().optional(),
          skipExternalFetch: z.boolean().optional(),
          limit: z
            .number()
            .int()
            .min(1)
            .max(MAX_FEED_PAGE_SIZE)
            .default(DEFAULT_FEED_PAGE_SIZE),
        }),
      )
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        const allNb = await db.select().from(neighborhoods);
        const nbMap = new Map(allNb.map((n) => [n.id, n]));
        const originNb =
          nbMap.get(ctx.elakaUser.primaryNeighborhoodId) ?? allNb[0]!;
        const targetIds = getTargetNeighborhoodIds(ctx.elakaUser, input.scope);

        const hasLive =
          input.useLiveCoords &&
          typeof input.lat === "number" &&
          typeof input.lng === "number";
        const originLat = hasLive ? input.lat! : originNb.lat;
        const originLng = hasLive ? input.lng! : originNb.lng;

        const detectedAreaLabel =
          hasLive && !input.skipExternalFetch
            ? await reverseGeocodeAreaLabel(originLat, originLng)
            : null;

        const dbRows = await db
          .select()
          .from(localPlaces)
          .where(inArray(localPlaces.neighborhoodId, targetIds))
          .orderBy(localPlaces.createdAt, localPlaces.id)
          .limit(MAX_FEED_PAGE_SIZE);
        const elakaSpots = dbRows
          .map((p) => {
            const nb = nbMap.get(p.neighborhoodId);
            const distanceKm = haversineDistanceKm(
              originLat,
              originLng,
              p.lat,
              p.lng,
            );
            return {
              id: `elaka_${p.id}`,
              dbId: p.id,
              name: p.name,
              category: p.category,
              address: p.address,
              openHours: p.openHours,
              phoneHint: p.phoneHint,
              description: p.description,
              lat: p.lat,
              lng: p.lng,
              distanceKm,
              ratingTenths: p.ratingTenths,
              reviewsCount: p.reviewsCount,
              neighborhoodId: p.neighborhoodId,
              neighborhoodNameEn: nb?.nameEn ?? "Dhaka",
              neighborhoodNameBn: nb?.nameBn ?? "ঢাকা",
              source: "elaka_spot" as const,
            };
          })
          .filter((p) =>
            hasLive ? p.distanceKm <= 12 : targetIds.includes(p.neighborhoodId),
          );

        const liveSpots =
          hasLive && !input.skipExternalFetch
            ? (
                await fetchLiveNearbyPlaces(
                  originLat,
                  originLng,
                  detectedAreaLabel,
                )
              ).map((p) => ({
                id: p.externalId,
                dbId: null as number | null,
                name: p.name,
                category: p.category,
                address: p.address,
                openHours: p.openHours,
                phoneHint: p.phoneHint,
                description: p.description,
                lat: p.lat,
                lng: p.lng,
                distanceKm: p.distanceKm,
                ratingTenths: p.ratingTenths,
                reviewsCount: p.reviewsCount,
                neighborhoodId: ctx.elakaUser.primaryNeighborhoodId,
                neighborhoodNameEn: p.neighborhoodNameEn,
                neighborhoodNameBn: p.neighborhoodNameBn,
                source: "live_map" as const,
              }))
            : [];

        let combined = [...elakaSpots, ...liveSpots];
        // Never broaden a neighborhood discovery query to all-country saved places.

        if (input.category && input.category !== "all") {
          combined = combined.filter((p) => p.category === input.category);
        }

        combined.sort(
          (a, b) =>
            a.distanceKm - b.distanceKm ||
            String(a.id).localeCompare(String(b.id)),
        );
        combined = combined.slice(0, input.limit);

        return {
          mode: hasLive ? ("live" as const) : ("saved" as const),
          originLat,
          originLng,
          detectedAreaLabel:
            detectedAreaLabel ??
            (hasLive
              ? `Live GPS (${originLat.toFixed(4)}, ${originLng.toFixed(4)})`
              : `${originNb.nameEn}, ${originNb.city}`),
          places: combined,
        };
      }),

    create: elakaProtectedProcedure
      .input(
        z.object({
          name: z.string().trim().min(2).max(140),
          category: z.string().min(2).max(40),
          address: z.string().trim().min(3).max(200),
          openHours: z.string().trim().min(2).max(80),
          phoneHint: z.string().trim().max(40).optional(),
          description: z.string().trim().min(6).max(800),
          neighborhoodId: z.number().int().positive(),
          lat: z.number().min(-90).max(90).optional(),
          lng: z.number().min(-180).max(180).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        requireConnectedNeighborhood(ctx.elakaUser, input.neighborhoodId);
        const nbRows = await db
          .select()
          .from(neighborhoods)
          .where(eq(neighborhoods.id, input.neighborhoodId))
          .limit(1);
        const nb = nbRows[0];
        if (!nb) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Neighborhood not found.",
          });
        }

        // Offset slightly around neighborhood centroid so map pins separate cleanly
        const jitterLat = (Math.random() - 0.5) * 0.008;
        const jitterLng = (Math.random() - 0.5) * 0.008;
        const finalLat =
          typeof input.lat === "number" ? input.lat : nb.lat + jitterLat;
        const finalLng =
          typeof input.lng === "number" ? input.lng : nb.lng + jitterLng;

        const [inserted] = await db
          .insert(localPlaces)
          .values({
            neighborhoodId: input.neighborhoodId,
            addedByUserId: ctx.elakaUser.id,
            name: input.name,
            category: input.category,
            address: input.address,
            openHours: input.openHours,
            phoneHint: input.phoneHint || null,
            description: input.description,
            lat: finalLat,
            lng: finalLng,
            ratingTenths: 48,
            reviewsCount: 1,
          })
          .$returningId();

        return { id: inserted!.id };
      }),
  }),

  chats: router({
    list: elakaProtectedProcedure
      .input(
        z
          .object({
            limit: z
              .number()
              .int()
              .min(1)
              .max(MAX_CHAT_PAGE_SIZE)
              .default(DEFAULT_FEED_PAGE_SIZE),
          })
          .optional(),
      )
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        const uid = ctx.elakaUser.id;
        const threads = await db
          .select()
          .from(chatThreads)
          .where(
            or(eq(chatThreads.buyerId, uid), eq(chatThreads.sellerId, uid)),
          )
          .orderBy(desc(chatThreads.lastMessageAt), desc(chatThreads.id))
          .limit(
            Math.min(
              input?.limit ?? DEFAULT_FEED_PAGE_SIZE,
              MAX_CHAT_PAGE_SIZE,
            ),
          );

        if (threads.length === 0) return [];

        const listingIds = threads.flatMap((t) =>
          t.listingId === null ? [] : [t.listingId],
        );
        const allListings = listingIds.length
          ? await db
              .select()
              .from(listings)
              .where(inArray(listings.id, listingIds))
          : [];
        const listingMap = new Map(allListings.map((l) => [l.id, l]));
        const userIds = [
          ...new Set(threads.flatMap((t) => [t.buyerId, t.sellerId])),
        ];
        const allUsers = userIds.length
          ? await db
              .select()
              .from(elakaUsers)
              .where(inArray(elakaUsers.id, userIds))
          : [];
        const userMap = new Map(allUsers.map((u) => [u.id, u]));
        const allNb = await db.select().from(neighborhoods);
        const nbMap = new Map(allNb.map((n) => [n.id, n]));

        const unreadRows = await db
          .select({
            threadId: chatMessages.threadId,
            count: sql<number>`count(*)`,
          })
          .from(chatMessages)
          .where(
            and(ne(chatMessages.senderId, uid), eq(chatMessages.isRead, false)),
          )
          .groupBy(chatMessages.threadId);
        const unreadMap = new Map(
          unreadRows.map((r) => [r.threadId, Number(r.count)]),
        );

        const blockedIds = new Set(
          (
            await db
              .select({
                blockerId: userBlocks.blockerId,
                blockedId: userBlocks.blockedId,
              })
              .from(userBlocks)
              .where(
                or(
                  eq(userBlocks.blockerId, uid),
                  eq(userBlocks.blockedId, uid),
                ),
              )
          ).flatMap((b) =>
            b.blockerId === uid ? [b.blockedId] : [b.blockerId],
          ),
        );
        return threads
          .filter(
            (t) => !blockedIds.has(t.buyerId === uid ? t.sellerId : t.buyerId),
          )
          .map((t) => {
            const listing =
              t.listingId === null ? undefined : listingMap.get(t.listingId);
            const peerId = t.buyerId === uid ? t.sellerId : t.buyerId;
            const peer = userMap.get(peerId);
            const nb = listing ? nbMap.get(listing.neighborhoodId) : null;
            return {
              id: t.id,
              listingId: t.listingId ?? 0,
              requestId: t.requestId,
              listingTitle:
                listing?.title ??
                (t.requestId ? "Direct chat" : "Neighborhood Item"),
              listingPriceBdt: listing?.priceBdt ?? 0,
              listingIsFree: listing?.isFree ?? false,
              listingStatus: listing?.status ?? "available",
              listingImageUrl: listing?.imageUrl ?? null,
              neighborhoodNameEn: nb?.nameEn ?? "Dhaka",
              peerName: peer?.displayName ?? "Neighbor",
              peerAvatarColor: peer?.avatarColor ?? "#2C99D6",
              peerTrustTenths: peer?.trustScoreTenths ?? 365,
              lastMessageText:
                t.lastMessageText || "Tap to start chatting about this item",
              lastMessageAt: t.lastMessageAt,
              unreadCount: unreadMap.get(t.id) ?? 0,
            };
          });
      }),

    startOrGet: elakaProtectedProcedure
      .input(z.object({ listingId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const listingRows = await db
          .select()
          .from(listings)
          .where(eq(listings.id, input.listingId))
          .limit(1);
        if (listingRows.length === 0) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Listing not found.",
          });
        }
        const listing = listingRows[0]!;
        if (
          listing.sellerId !== ctx.elakaUser.id &&
          (await hasUserBlock(db, ctx.elakaUser.id, listing.sellerId))
        ) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "You cannot start a chat with this user.",
          });
        }
        if (listing.sellerId === ctx.elakaUser.id) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "This is your own listing. Neighbor inquiries will appear in your Chats tab.",
          });
        }

        const existing = await db
          .select()
          .from(chatThreads)
          .where(
            and(
              eq(chatThreads.listingId, listing.id),
              eq(chatThreads.buyerId, ctx.elakaUser.id),
            ),
          )
          .limit(1);

        if (existing.length > 0) {
          return { threadId: existing[0]!.id };
        }

        const [inserted] = await db
          .insert(chatThreads)
          .values({
            listingId: listing.id,
            buyerId: ctx.elakaUser.id,
            sellerId: listing.sellerId,
            lastMessageText: "",
            lastMessageAt: new Date(),
          })
          .$returningId();

        return { threadId: inserted!.id };
      }),

    lookupUser: elakaProtectedProcedure
      .input(
        z.object({
          publicUserId: z
            .string()
            .trim()
            .regex(/^ELK-\d{6}$/i),
        }),
      )
      .query(async ({ ctx, input }) => {
        await enforceRateLimit(
          ctx.req,
          ctx.res,
          "chat-user-lookup",
          { userId: ctx.elakaUser.id, deviceId: ctx.elakaUser.deviceId },
          { limit: 60, windowMs: 15 * 60 * 1000 },
        );
        const db = await requireDb();
        const rows = await db
          .select({
            id: elakaUsers.id,
            publicUserId: elakaUsers.publicUserId,
            displayName: elakaUsers.displayName,
            avatarColor: elakaUsers.avatarColor,
            trustScoreTenths: elakaUsers.trustScoreTenths,
            verifiedAt: elakaUsers.verifiedAt,
          })
          .from(elakaUsers)
          .where(eq(elakaUsers.publicUserId, input.publicUserId.toUpperCase()))
          .limit(1);
        if (!rows[0] || (await hasUserBlock(db, ctx.elakaUser.id, rows[0].id)))
          return null;
        return rows[0];
      }),

    sendRequest: elakaProtectedProcedure
      .input(
        z.object({
          recipientPublicUserId: z
            .string()
            .trim()
            .regex(/^ELK-\d{6}$/i),
          initialMessage: z.string().trim().max(1000).optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        await enforceRateLimit(
          ctx.req,
          ctx.res,
          "chat-request-send",
          { userId: ctx.elakaUser.id, deviceId: ctx.elakaUser.deviceId },
          { limit: 20, windowMs: 60 * 60 * 1000 },
        );
        const db = await requireDb();
        const targetRows = await db
          .select()
          .from(elakaUsers)
          .where(
            eq(
              elakaUsers.publicUserId,
              input.recipientPublicUserId.toUpperCase(),
            ),
          )
          .limit(1);
        const target = targetRows[0];
        if (!target)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Elaka user not found.",
          });
        if (target.id === ctx.elakaUser.id)
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "You cannot send a chat request to yourself.",
          });
        if (await hasUserBlock(db, ctx.elakaUser.id, target.id))
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "You cannot contact this user.",
          });
        const existing = await db
          .select()
          .from(chatRequests)
          .where(
            and(
              eq(chatRequests.requesterId, ctx.elakaUser.id),
              eq(chatRequests.recipientId, target.id),
              eq(chatRequests.status, "pending"),
            ),
          )
          .limit(1);
        if (existing.length)
          throw new TRPCError({
            code: "CONFLICT",
            message: "A chat request is already pending.",
          });
        const [inserted] = await db
          .insert(chatRequests)
          .values({
            requesterId: ctx.elakaUser.id,
            recipientId: target.id,
            status: "pending",
            initialMessage: input.initialMessage?.trim() || null,
          })
          .$returningId();
        return {
          requestId: inserted!.id,
          status: "pending" as const,
          recipient: {
            id: target.id,
            publicUserId: target.publicUserId,
            displayName: target.displayName,
            avatarColor: target.avatarColor,
            trustScoreTenths: target.trustScoreTenths,
            verifiedAt: target.verifiedAt,
          },
        };
      }),

    listRequests: elakaProtectedProcedure
      .input(
        z
          .object({
            direction: z.enum(["incoming", "outgoing", "all"]).default("all"),
            status: z.enum(["pending", "accepted", "declined"]).optional(),
          })
          .optional(),
      )
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        const direction = input?.direction ?? "all";
        const ownership =
          direction === "incoming"
            ? eq(chatRequests.recipientId, ctx.elakaUser.id)
            : direction === "outgoing"
              ? eq(chatRequests.requesterId, ctx.elakaUser.id)
              : or(
                  eq(chatRequests.recipientId, ctx.elakaUser.id),
                  eq(chatRequests.requesterId, ctx.elakaUser.id),
                );
        const conditions = input?.status
          ? and(ownership, eq(chatRequests.status, input.status))
          : ownership;
        const rows = await db
          .select()
          .from(chatRequests)
          .where(conditions)
          .orderBy(desc(chatRequests.createdAt))
          .limit(100);
        const ids = [
          ...new Set(rows.flatMap((r) => [r.requesterId, r.recipientId])),
        ];
        const users = ids.length
          ? await db
              .select({
                id: elakaUsers.id,
                publicUserId: elakaUsers.publicUserId,
                displayName: elakaUsers.displayName,
                avatarColor: elakaUsers.avatarColor,
                trustScoreTenths: elakaUsers.trustScoreTenths,
                verifiedAt: elakaUsers.verifiedAt,
              })
              .from(elakaUsers)
              .where(inArray(elakaUsers.id, ids))
          : [];
        const userMap = new Map(users.map((u) => [u.id, u]));
        return rows.map((r) => ({
          ...r,
          requester: userMap.get(r.requesterId) ?? null,
          recipient: userMap.get(r.recipientId) ?? null,
        }));
      }),

    respondToRequest: elakaProtectedProcedure
      .input(
        z.object({
          requestId: z.number().int().positive(),
          status: z.enum(["accepted", "declined"]),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const db = await requireDb();
        const rows = await db
          .select()
          .from(chatRequests)
          .where(eq(chatRequests.id, input.requestId))
          .limit(1);
        const request = rows[0];
        if (!request)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Chat request not found.",
          });
        if (request.recipientId !== ctx.elakaUser.id)
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Only the recipient can respond to this request.",
          });
        if (request.status !== "pending")
          throw new TRPCError({
            code: "CONFLICT",
            message: "This chat request has already been answered.",
          });
        await db
          .update(chatRequests)
          .set({ status: input.status })
          .where(eq(chatRequests.id, request.id));
        if (input.status === "declined")
          return { status: "declined" as const, threadId: null };
        const existing = await db
          .select()
          .from(chatThreads)
          .where(eq(chatThreads.requestId, request.id))
          .limit(1);
        if (existing.length)
          return { status: "accepted" as const, threadId: existing[0]!.id };
        const [inserted] = await db
          .insert(chatThreads)
          .values({
            requestId: request.id,
            listingId: null,
            buyerId: request.requesterId,
            sellerId: request.recipientId,
            lastMessageText: request.initialMessage ?? "",
            lastMessageAt: new Date(),
          })
          .$returningId();
        if (request.initialMessage)
          await db.insert(chatMessages).values({
            threadId: inserted!.id,
            senderId: request.requesterId,
            body: request.initialMessage,
            isRead: false,
          });
        return { status: "accepted" as const, threadId: inserted!.id };
      }),

    getDirectThread: elakaProtectedProcedure
      .input(z.object({ requestId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        const rows = await db
          .select()
          .from(chatRequests)
          .where(
            and(
              eq(chatRequests.id, input.requestId),
              or(
                eq(chatRequests.requesterId, ctx.elakaUser.id),
                eq(chatRequests.recipientId, ctx.elakaUser.id),
              ),
              eq(chatRequests.status, "accepted"),
            ),
          )
          .limit(1);
        if (!rows.length)
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Accepted chat request not found.",
          });
        const request = rows[0]!;
        const peerId =
          request.requesterId === ctx.elakaUser.id
            ? request.recipientId
            : request.requesterId;
        if (await hasUserBlock(db, ctx.elakaUser.id, peerId))
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "This chat is unavailable.",
          });
        const threads = await db
          .select({ id: chatThreads.id })
          .from(chatThreads)
          .where(eq(chatThreads.requestId, input.requestId))
          .limit(1);
        return { threadId: threads[0]?.id ?? null };
      }),

    messages: elakaProtectedProcedure
      .input(z.object({ threadId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const db = await requireDb();
        const uid = ctx.elakaUser.id;
        const threadRows = await db
          .select()
          .from(chatThreads)
          .where(eq(chatThreads.id, input.threadId))
          .limit(1);
        if (threadRows.length === 0) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Chat thread not found.",
          });
        }
        const thread = threadRows[0]!;
        if (thread.buyerId !== uid && thread.sellerId !== uid) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Not a participant in this chat.",
          });
        }
        const blockedPeerId =
          thread.buyerId === uid ? thread.sellerId : thread.buyerId;
        if (await hasUserBlock(db, uid, blockedPeerId))
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "This chat is unavailable.",
          });

        // Mark incoming messages read
        await db
          .update(chatMessages)
          .set({ isRead: true })
          .where(
            and(
              eq(chatMessages.threadId, thread.id),
              ne(chatMessages.senderId, uid),
            ),
          );

        const msgs = await db
          .select()
          .from(chatMessages)
          .where(eq(chatMessages.threadId, thread.id))
          .orderBy(chatMessages.createdAt, chatMessages.id)
          .limit(MAX_CHAT_PAGE_SIZE);

        const listingRows = await db
          .select()
          .from(listings)
          .where(
            thread.listingId === null
              ? sql`1 = 0`
              : eq(listings.id, thread.listingId),
          )
          .limit(1);
        const listing = listingRows[0] ?? null;

        const peerId =
          thread.buyerId === uid ? thread.sellerId : thread.buyerId;
        const peerRows = await db
          .select()
          .from(elakaUsers)
          .where(eq(elakaUsers.id, peerId))
          .limit(1);
        const peer = peerRows[0] ?? null;

        return {
          thread: {
            id: thread.id,
            listingId: thread.listingId,
            requestId: thread.requestId,
            listingTitle:
              listing?.title ??
              (thread.requestId ? "Direct chat" : "Marketplace Item"),
            listingPriceBdt: listing?.priceBdt ?? 0,
            listingIsFree: listing?.isFree ?? false,
            listingStatus: listing?.status ?? "available",
            listingImageUrl: listing?.imageUrl ?? null,
            meetupLandmark: listing?.meetupLandmark ?? "",
            peerName: peer?.displayName ?? "Neighbor",
            peerAvatarColor: peer?.avatarColor ?? "#2C99D6",
            peerTrustTenths: peer?.trustScoreTenths ?? 365,
          },
          messages: msgs.map((m) => ({
            ...m,
            isMine: m.senderId === uid,
          })),
        };
      }),

    send: elakaProtectedProcedure
      .input(
        z.object({
          threadId: z.number().int().positive(),
          body: z.string().trim().max(1000).optional(),
          imageUrl: z.string().max(512).nullable().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        await enforceRateLimit(
          ctx.req,
          ctx.res,
          "chat-send",
          { userId: ctx.elakaUser.id, deviceId: ctx.elakaUser.deviceId },
          { limit: 60, windowMs: 15 * 60 * 1000 },
        );
        const db = await requireDb();
        const uid = ctx.elakaUser.id;
        const threadRows = await db
          .select()
          .from(chatThreads)
          .where(eq(chatThreads.id, input.threadId))
          .limit(1);
        if (threadRows.length === 0) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Chat thread not found.",
          });
        }
        const thread = threadRows[0]!;
        if (thread.buyerId !== uid && thread.sellerId !== uid) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Not a participant in this chat.",
          });
        }
        const peerId =
          thread.buyerId === uid ? thread.sellerId : thread.buyerId;
        if (await hasUserBlock(db, uid, peerId))
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "This chat is unavailable.",
          });

        const messageBody =
          input.body?.trim() || (input.imageUrl ? "[Image]" : "");
        if (!messageBody && !input.imageUrl) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Message text or an image is required.",
          });
        }
        requireOwnedElakaMediaUrl(input.imageUrl, uid);

        const now = new Date();
        const [inserted] = await db
          .insert(chatMessages)
          .values({
            threadId: thread.id,
            senderId: uid,
            body: messageBody,
            imageUrl: input.imageUrl ?? null,
            isRead: false,
            createdAt: now,
          })
          .$returningId();

        await db
          .update(chatThreads)
          .set({
            lastMessageText:
              input.imageUrl && !input.body
                ? "Photo"
                : messageBody.slice(0, 240),
            lastMessageAt: now,
          })
          .where(eq(chatThreads.id, thread.id));

        return { id: inserted!.id };
      }),
  }),
});
