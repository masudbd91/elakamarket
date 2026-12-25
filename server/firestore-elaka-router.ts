import crypto from "node:crypto";
import { TRPCError } from "@trpc/server";
import type {
  DocumentData,
  DocumentReference,
  Firestore,
  Transaction,
} from "firebase-admin/firestore";
import { z } from "zod";
import {
  haversineDistanceKm,
  isEligibleSecondaryNeighborhood,
  maskBangladeshPhone,
  MAX_SECONDARY_NEIGHBORHOOD_KM,
  normalizeBangladeshPhone,
} from "../shared/elaka";
import { firebaseProtectedProcedure, publicProcedure, router } from "./_core/trpc";
import { enforceRateLimit } from "./rate-limit";
import {
  allocateNumericId,
  dateValue,
  ensureFirestoreNeighborhoods,
  getByNumericId,
  requireFirestore,
  type FirestoreElakaUser,
  type FirestoreNeighborhood,
} from "./firestore-repositories";
import {
  deleteFirebaseStoragePath,
  deleteFirebaseStoragePrefix,
  getFirebaseStorageUrl,
  promoteStagedFirebaseImage,
  uploadStagedFirebaseImage,
  type FirebaseImageContentType,
} from "./firebase-listing-transaction";
import { getFirebaseAdmin } from "./firebase-admin";
import {
  fetchLiveNearbyPlaces,
  getBrowserGoogleMapsJsUrl,
  reverseGeocodeAreaLabel,
} from "./nearby-discovery";

type UserDoc = FirestoreElakaUser;
type NeighborhoodDoc = FirestoreNeighborhood;
type AnyDoc = { id: number; createdAt?: unknown; updatedAt?: unknown };
type ListingFavoriteDoc = AnyDoc & { userId: number; listingId: number };
type ListingThreadDoc = AnyDoc & { listingId?: number };
type CommunityLikeDoc = AnyDoc & { userId: number; postId: number };
type CommunityCommentDoc = AnyDoc & { postId: number };
type PlaceDoc = AnyDoc & {
  neighborhoodId: number;
  name: string;
  category: string;
  address: string;
  openHours: string;
  phoneHint: string;
  description: string;
  lat: number;
  lng: number;
  ratingTenths: number;
  reviewsCount: number;
};
type ChatMessageDoc = AnyDoc & {
  threadId: number;
  senderId: number;
  senderAuthUid: string;
  body: string;
  imageUrl: string | null;
  isRead: boolean;
};
type ChatRequestDoc = AnyDoc & {
  requesterId: number;
  requesterAuthUid: string;
  recipientId: number;
  recipientAuthUid: string;
  listingId?: number | null;
  status: "pending" | "accepted" | "declined";
  initialMessage: string | null;
};
type ListingDoc = AnyDoc & {
  sellerId: number;
  sellerAuthUid: string;
  neighborhoodId: number;
  title: string;
  description: string;
  category: string;
  priceBdt: number;
  isFree: boolean;
  isNegotiable: boolean;
  condition: string;
  status: "available" | "reserved" | "sold";
  imagePath: string | null;
  imageCount: number;
  meetupLandmark: string;
  viewsCount: number;
};
type PostDoc = AnyDoc & {
  authorId: number;
  authorAuthUid: string;
  neighborhoodId: number;
  topic: string;
  title: string;
  body: string;
  imageUrl: string | null;
  imageCount: number;
};

const MAX_FEED_PAGE_SIZE = 100;
const DEFAULT_FEED_PAGE_SIZE = 50;
const MAX_CHAT_PAGE_SIZE = 100;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const mediaTypes = ["image/jpeg", "image/png", "image/webp"] as const;
const mediaTypeSchema = z.enum(mediaTypes);

function hashIndex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function numericIdTransaction(
  transaction: Transaction,
  firestore: Firestore,
  collectionName: string,
): Promise<number> {
  const ref = firestore.collection("seed_meta").doc(`counter_${collectionName}`);
  return transaction.get(ref).then((snapshot) => {
    const current = snapshot.exists ? Number(snapshot.get("value")) : 0;
    if (!Number.isSafeInteger(current) || current < 0) {
      throw new Error(`Invalid Firestore ID counter for ${collectionName}.`);
    }
    const next = current + 1;
    transaction.set(ref, { value: next });
    return next;
  });
}

async function allDocs<T extends object>(
  firestore: Firestore,
  collection: string,
): Promise<T[]> {
  const snapshot = await firestore.collection(collection).get();
  return snapshot.docs.map((document) => document.data() as T);
}

async function docsByNumericIds<T extends DocumentData>(
  firestore: Firestore,
  collection: string,
  ids: number[],
): Promise<T[]> {
  const unique = [...new Set(ids)];
  const output: T[] = [];
  for (let index = 0; index < unique.length; index += 30) {
    const group = unique.slice(index, index + 30);
    if (!group.length) continue;
    const snapshot = await firestore
      .collection(collection)
      .where("id", "in", group)
      .get();
    output.push(...snapshot.docs.map((document) => document.data() as T));
  }
  return output;
}

async function userById(firestore: Firestore, id: number): Promise<UserDoc | null> {
  const found = await firestore
    .collection("elaka_users")
    .where("id", "==", id)
    .limit(1)
    .get();
  return found.empty ? null : (found.docs[0]!.data() as UserDoc);
}

async function userByPublicId(
  firestore: Firestore,
  publicUserId: string,
): Promise<UserDoc | null> {
  const found = await firestore
    .collection("elaka_users")
    .where("publicUserId", "==", publicUserId)
    .limit(1)
    .get();
  return found.empty ? null : (found.docs[0]!.data() as UserDoc);
}

async function acceptedRequestForThread(
  firestore: Firestore,
  thread: DocumentData,
): Promise<ChatRequestDoc> {
  const requestId = thread.requestId;
  if (!Number.isSafeInteger(requestId) || requestId < 1) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "This chat is not available before recipient acceptance.",
    });
  }
  const snapshot = await firestore.collection("chat_requests").doc(String(requestId)).get();
  const request = snapshot.data() as ChatRequestDoc | undefined;
  if (
    !snapshot.exists ||
    !request ||
    request.status !== "accepted" ||
    request.requesterId !== thread.buyerId ||
    request.recipientId !== thread.sellerId ||
    request.requesterAuthUid !== thread.buyerAuthUid ||
    request.recipientAuthUid !== thread.sellerAuthUid ||
    (request.listingId ?? null) !== (thread.listingId ?? null)
  ) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "This chat request has not been accepted.",
    });
  }
  return request;
}

async function neighborhoodsById(
  firestore: Firestore,
  ids: number[],
): Promise<Map<number, NeighborhoodDoc>> {
  const unique = [...new Set(ids)];
  const docs = await Promise.all(
    unique.map((id) =>
      firestore.collection("neighborhoods").doc(String(id)).get(),
    ),
  );
  return new Map(
    docs
      .filter((document) => document.exists)
      .map((document) => [Number(document.get("id")), document.data() as NeighborhoodDoc]),
  );
}

function targetNeighborhoodIds(
  user: FirestoreElakaUser,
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

function requireConnectedNeighborhood(user: FirestoreElakaUser, id: number): void {
  if (!targetNeighborhoodIds(user, "both").includes(id)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "You can only use your verified connected neighborhoods.",
    });
  }
}

function profile(
  user: UserDoc,
  neighborhoods: Map<number, NeighborhoodDoc>,
) {
  const primaryNeighborhood = neighborhoods.get(user.primaryNeighborhoodId) ?? null;
  const secondaryNeighborhood = user.secondaryNeighborhoodId
    ? neighborhoods.get(user.secondaryNeighborhoodId) ?? null
    : null;
  return {
    id: user.id,
    publicUserId: user.publicUserId,
    phone: user.phone,
    maskedPhone: user.maskedPhone || maskBangladeshPhone(user.phone),
    deviceId: user.deviceId,
    displayName: user.displayName,
    avatarColor: user.avatarColor,
    trustScoreTenths: user.trustScoreTenths,
    primaryNeighborhoodId: user.primaryNeighborhoodId,
    secondaryNeighborhoodId: user.secondaryNeighborhoodId,
    activeScope: user.activeScope,
    firstBadgeUnlocked: user.firstBadgeUnlocked,
    verifiedAt: dateValue(user.verifiedAt),
    primaryNeighborhood,
    secondaryNeighborhood,
  };
}

function publicUser(user: UserDoc | null) {
  if (!user) return null;
  return {
    id: user.id,
    publicUserId: user.publicUserId,
    displayName: user.displayName,
    avatarColor: user.avatarColor,
    trustScoreTenths: user.trustScoreTenths,
    verifiedAt: dateValue(user.verifiedAt),
  };
}

function isImageBytes(bytes: Buffer, contentType: FirebaseImageContentType): boolean {
  if (contentType === "image/jpeg") {
    return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (contentType === "image/png") {
    return bytes.length > 8 &&
      bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  }
  return bytes.length > 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP";
}

function requireStagedImagePath(value: string | null | undefined, authUid: string): string | null {
  if (!value) return null;
  const prefix = `media/users/${authUid}/upload-`;
  if (!value.startsWith(prefix) || value.includes("..") || value.includes("\\")) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Image must be an Elaka upload owned by this account.",
    });
  }
  return value;
}

function firebasePhone(ctx: { firebaseAuthUser: { phone_number?: string } }): string {
  const phone = ctx.firebaseAuthUser.phone_number;
  if (!phone) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "The verified Firebase account does not contain a phone number.",
    });
  }
  const normalized = normalizeBangladeshPhone(phone);
  if (!normalized.ok) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Elaka requires a verified Bangladesh mobile number.",
    });
  }
  return normalized.e164;
}

function requireCurrentDevice(
  ctx: { req: { headers: Record<string, string | string[] | undefined> } },
  deviceId: string,
): void {
  const rawDeviceId = ctx.req.headers["x-elaka-device-id"];
  const currentDeviceId = Array.isArray(rawDeviceId) ? rawDeviceId[0] : rawDeviceId;
  if (!currentDeviceId || currentDeviceId !== deviceId) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Device verification is out of date. Refresh and try again.",
    });
  }
}

function bindingConflict(kind: "device" | "transfer"): never {
  throw new TRPCError({
    code: "CONFLICT",
    message:
      kind === "device"
        ? "This device is already bound to a different phone number."
        : "This phone number is already verified on another device. Confirm the account transfer to continue.",
  });
}

async function isBlocked(
  firestore: Firestore,
  firstUserId: number,
  secondUserId: number,
): Promise<boolean> {
  const [forward, reverse] = await Promise.all([
    firestore.collection("user_blocks").doc(`${firstUserId}_${secondUserId}`).get(),
    firestore.collection("user_blocks").doc(`${secondUserId}_${firstUserId}`).get(),
  ]);
  return forward.exists || reverse.exists;
}

async function blockedIds(firestore: Firestore, userId: number): Promise<Set<number>> {
  const [asBlocker, asBlocked] = await Promise.all([
    firestore.collection("user_blocks").where("blockerId", "==", userId).get(),
    firestore.collection("user_blocks").where("blockedId", "==", userId).get(),
  ]);
  return new Set([
    ...asBlocker.docs.map((document) => Number(document.get("blockedId"))),
    ...asBlocked.docs.map((document) => Number(document.get("blockerId"))),
  ]);
}

async function getSignedImage<
  T extends { imageUrl?: string | null; imagePath?: string | null },
>(document: T): Promise<Omit<T, "imagePath"> & { imageUrl: string | null }> {
  const imagePath = document.imagePath ?? document.imageUrl ?? null;
  if (!imagePath?.startsWith("media/")) {
    const { imagePath: _imagePath, ...rest } = document;
    return { ...rest, imageUrl: imagePath };
  }
  const { imagePath: _imagePath, ...rest } = document;
  return { ...rest, imageUrl: await getFirebaseStorageUrl(imagePath) };
}

function dateSort(value: unknown): number {
  try {
    return dateValue(value).getTime();
  } catch {
    return 0;
  }
}

async function deleteDocs(
  firestore: Firestore,
  refs: DocumentReference[],
): Promise<void> {
  for (let index = 0; index < refs.length; index += 400) {
    const batch = firestore.batch();
    for (const ref of refs.slice(index, index + 400)) {
      batch.delete(ref);
    }
    await batch.commit();
  }
}

const elakaProtectedProcedure = firebaseProtectedProcedure.use(
  async ({ ctx, next }) => {
    if (!ctx.elakaUser) {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: "Verify your Bangladesh phone number on this device to continue.",
      });
    }
    return next({
      ctx: {
        ...ctx,
        elakaUser: ctx.elakaUser,
      },
    });
  },
);

export const firestoreElakaRouter = router({
  safety: router({
    isBlocked: elakaProtectedProcedure
      .input(z.object({ userId: z.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const firestore = requireFirestore();
        if (input.userId === ctx.elakaUser?.id) return { blocked: false };
        const target = await userById(firestore, input.userId);
        if (!target) return { blocked: false };
        const block = await firestore
          .collection("user_blocks")
          .doc(`${ctx.elakaUser!.id}_${input.userId}`)
          .get();
        return { blocked: block.exists };
      }),

    blockUser: elakaProtectedProcedure
      .input(z.object({ userId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        if (input.userId === ctx.elakaUser!.id) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot block yourself." });
        }
        const firestore = requireFirestore();
        const target = await userById(firestore, input.userId);
        if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "User not found." });
        await firestore.collection("user_blocks").doc(`${ctx.elakaUser!.id}_${input.userId}`).set({
          blockerId: ctx.elakaUser!.id,
          blockedId: input.userId,
          blockerAuthUid: ctx.firebaseAuthUser.uid,
          blockedAuthUid: target.authUid,
          createdAt: new Date(),
          updatedAt: new Date(),
        }, { merge: true });
        return { ok: true };
      }),

    unblockUser: elakaProtectedProcedure
      .input(z.object({ userId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        const firestore = requireFirestore();
        await firestore.collection("user_blocks").doc(`${ctx.elakaUser!.id}_${input.userId}`).delete();
        return { ok: true };
      }),

    submitReport: elakaProtectedProcedure
      .input(z.object({
        targetType: z.enum(["user", "listing", "post", "chat"]),
        targetId: z.number().int().positive(),
        reason: z.string().trim().min(2).max(80),
        details: z.string().trim().max(2000).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        if (input.targetType === "user" && input.targetId === ctx.elakaUser!.id) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot report yourself." });
        }
        const firestore = requireFirestore();
        const reportId = await allocateNumericId(firestore, "user_reports");
        const report = {
          id: reportId,
          reporterId: ctx.elakaUser!.id,
          reporterAuthUid: ctx.firebaseAuthUser.uid,
          targetType: input.targetType,
          targetId: input.targetId,
          reason: input.reason,
          details: input.details?.trim() || null,
          status: "open",
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        await firestore.collection("user_reports").doc(String(reportId)).create(report);
        return { id: reportId, status: "open" as const };
      }),

    myReports: elakaProtectedProcedure.query(async ({ ctx }) => {
      const firestore = requireFirestore();
      const reports = await firestore
        .collection("user_reports")
        .where("reporterId", "==", ctx.elakaUser!.id)
        .get();
      return reports.docs
        .map((document) => document.data())
        .sort((a, b) => dateSort(b.createdAt) - dateSort(a.createdAt))
        .map(({ id, targetType, targetId, reason, status, createdAt, updatedAt }) => ({
          id,
          targetType,
          targetId,
          reason,
          status,
          createdAt: dateValue(createdAt),
          updatedAt: dateValue(updatedAt),
        }));
    }),
  }),

  auth: router({
    checkFirebasePhoneBinding: firebaseProtectedProcedure
      .input(z.object({ deviceId: z.string().min(8).max(128) }))
      .mutation(async ({ ctx, input }) => {
        requireCurrentDevice(ctx, input.deviceId);
        await enforceRateLimit(ctx.req, ctx.res, "auth-firebase-binding", { deviceId: input.deviceId }, { limit: 30, windowMs: 15 * 60 * 1000 });
        const firestore = requireFirestore();
        const phone = firebasePhone(ctx);
        const [phoneIndex, deviceIndex] = await Promise.all([
          firestore.collection("elaka_phone_bindings").doc(hashIndex(phone)).get(),
          firestore.collection("elaka_device_bindings").doc(hashIndex(input.deviceId)).get(),
        ]);
        if (deviceIndex.exists && deviceIndex.get("authUid") !== ctx.firebaseAuthUser.uid) bindingConflict("device");
        const sameAccount = phoneIndex.exists && phoneIndex.get("authUid") === ctx.firebaseAuthUser.uid;
        const account = sameAccount
          ? await firestore.collection("elaka_users").doc(ctx.firebaseAuthUser.uid).get()
          : null;
        const existingDevice = account?.exists ? account.get("deviceId") : null;
        if (phoneIndex.exists && !sameAccount) {
          throw new TRPCError({ code: "CONFLICT", message: "This verified phone number is linked to a different account." });
        }
        return {
          isExistingAccount: Boolean(sameAccount),
          isDeviceTransfer: Boolean(sameAccount && existingDevice !== input.deviceId),
          isReturningSameDevice: Boolean(sameAccount && existingDevice === input.deviceId),
        };
      }),

    completeFirebaseOnboarding: firebaseProtectedProcedure
      .input(z.object({
        deviceId: z.string().min(8).max(128),
        allowDeviceTransfer: z.boolean().default(false),
        displayName: z.string().trim().min(2).max(60).optional(),
        primaryNeighborhoodId: z.number().int().positive().optional(),
        secondaryNeighborhoodId: z.number().int().positive().nullable().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        requireCurrentDevice(ctx, input.deviceId);
        await enforceRateLimit(ctx.req, ctx.res, "auth-firebase-onboarding", { deviceId: input.deviceId }, { limit: 12, windowMs: 15 * 60 * 1000 });
        const firestore = requireFirestore();
        await ensureFirestoreNeighborhoods(firestore);
        const phone = firebasePhone(ctx);
        const authUid = ctx.firebaseAuthUser.uid;
        const phoneRef = firestore.collection("elaka_phone_bindings").doc(hashIndex(phone));
        const deviceRef = firestore.collection("elaka_device_bindings").doc(hashIndex(input.deviceId));
        const userRef = firestore.collection("elaka_users").doc(authUid);
        const onboardingResult = await firestore.runTransaction(async (transaction) => {
          const [phoneIndex, deviceIndex, userSnapshot] = await Promise.all([
            transaction.get(phoneRef),
            transaction.get(deviceRef),
            transaction.get(userRef),
          ]);
          if (deviceIndex.exists && deviceIndex.get("authUid") !== authUid) bindingConflict("device");
          if (phoneIndex.exists && phoneIndex.get("authUid") !== authUid) {
            throw new TRPCError({ code: "CONFLICT", message: "This verified phone number is linked to a different account." });
          }
          const existing = userSnapshot.exists ? userSnapshot.data() as UserDoc : null;
          if (existing && existing.phone !== phone) {
            throw new TRPCError({ code: "CONFLICT", message: "The verified phone number does not match this account." });
          }
          if (phoneIndex.exists && !existing) {
            throw new TRPCError({ code: "CONFLICT", message: "The phone account changed. Please verify again." });
          }
          if (existing && existing.deviceId !== input.deviceId && !input.allowDeviceTransfer) {
            bindingConflict("transfer");
          }
          let record: UserDoc;
          if (existing) {
            const oldDeviceRef = firestore.collection("elaka_device_bindings").doc(hashIndex(existing.deviceId));
            const oldDeviceIndex = existing.deviceId === input.deviceId
              ? null
              : await transaction.get(oldDeviceRef);
            if (oldDeviceIndex?.exists && oldDeviceIndex.get("authUid") !== authUid) {
              bindingConflict("device");
            }
            const patch: DocumentData = {
              deviceId: input.deviceId,
              updatedAt: new Date(),
            };
            transaction.set(userRef, patch, { merge: true });
            if (existing.deviceId !== input.deviceId) {
              transaction.delete(oldDeviceRef);
            }
            transaction.set(deviceRef, { authUid, updatedAt: new Date() });
            transaction.set(phoneRef, { authUid, updatedAt: new Date() });
            record = { ...existing, deviceId: input.deviceId, updatedAt: new Date() };
          } else {
            const displayName = input.displayName?.trim();
            if (!displayName || displayName.length < 2) {
              throw new TRPCError({ code: "BAD_REQUEST", message: "Please enter your name to finish setting up your account." });
            }
            const primaryId = input.primaryNeighborhoodId;
            if (!primaryId) {
              throw new TRPCError({ code: "BAD_REQUEST", message: "Please select your primary neighborhood first." });
            }
            const neighborhoodMap = await neighborhoodsById(firestore, [
              primaryId,
              ...(input.secondaryNeighborhoodId ? [input.secondaryNeighborhoodId] : []),
            ]);
            const primary = neighborhoodMap.get(primaryId);
            if (!primary) throw new TRPCError({ code: "BAD_REQUEST", message: "Selected primary neighborhood not found." });
            const secondaryId = input.secondaryNeighborhoodId ?? null;
            if (secondaryId !== null) {
              const secondary = neighborhoodMap.get(secondaryId);
              if (!secondary) throw new TRPCError({ code: "BAD_REQUEST", message: "Selected nearby neighborhood not found." });
              if (!isEligibleSecondaryNeighborhood(primary, secondary).eligible) {
                throw new TRPCError({
                  code: "BAD_REQUEST",
                  message: `Your second neighborhood must be within ${MAX_SECONDARY_NEIGHBORHOOD_KM} km of ${primary.nameEn}.`,
                });
              }
            }
            const id = await numericIdTransaction(transaction, firestore, "elaka_users");
            if (id > 999999) {
              throw new TRPCError({ code: "CONFLICT", message: "No more public Elaka IDs are available." });
            }
            const palette = ["#2C99D6", "#EB2F33", "#1E7CB3", "#0F766E", "#D97706"];
            const now = new Date();
            record = {
              id,
              authUid,
              phone,
              maskedPhone: maskBangladeshPhone(phone),
              deviceId: input.deviceId,
              publicUserId: `ELK-${String(id).padStart(6, "0")}`,
              displayName,
              avatarColor: palette[crypto.randomInt(0, palette.length)]!,
              trustScoreTenths: 365,
              primaryNeighborhoodId: primaryId,
              secondaryNeighborhoodId: secondaryId,
              activeScope: secondaryId ? "both" : "primary",
              firstBadgeUnlocked: false,
              verifiedAt: now,
              createdAt: now,
              updatedAt: now,
            };
            transaction.create(userRef, record);
            transaction.set(deviceRef, { authUid, updatedAt: now });
            transaction.set(phoneRef, { authUid, updatedAt: now });
          }
          return {
            user: record,
            transferredDevice: Boolean(existing && existing.deviceId !== input.deviceId),
          };
        });
        const outputUser = onboardingResult.user;
        if (onboardingResult.transferredDevice) {
          const previousSessions = await firestore
            .collection("elaka_sessions")
            .where("userId", "==", outputUser.id)
            .get();
          await deleteDocs(firestore, previousSessions.docs.map((document) => document.ref));
        }
        const neighborhoods = await neighborhoodsById(firestore, [
          outputUser.primaryNeighborhoodId,
          ...(outputUser.secondaryNeighborhoodId ? [outputUser.secondaryNeighborhoodId] : []),
        ]);
        return { token: null, user: profile(outputUser, neighborhoods) };
      }),

    deviceStatus: publicProcedure
      .input(z.object({ deviceId: z.string().min(8).max(128) }))
      .query(async ({ ctx, input }) => {
        requireCurrentDevice(ctx, input.deviceId);
        await enforceRateLimit(ctx.req, ctx.res, "auth-device-status", { deviceId: input.deviceId }, { limit: 30, windowMs: 15 * 60 * 1000 });
        const firestore = requireFirestore();
        await ensureFirestoreNeighborhoods(firestore);
        if (ctx.elakaUser && ctx.elakaUser.deviceId === input.deviceId) {
          const account = ctx.elakaUser as UserDoc;
          const neighborhoods = await neighborhoodsById(firestore, [
            account.primaryNeighborhoodId,
            ...(account.secondaryNeighborhoodId ? [account.secondaryNeighborhoodId] : []),
          ]);
          return {
            authenticated: true as const,
            deviceBound: true,
            boundMaskedPhone: account.maskedPhone || maskBangladeshPhone(account.phone),
            user: profile(account, neighborhoods),
          };
        }
        const binding = await firestore
          .collection("elaka_device_bindings")
          .doc(hashIndex(input.deviceId))
          .get();
        if (!binding.exists) {
          return { authenticated: false as const, deviceBound: false, boundMaskedPhone: null, user: null };
        }
        const accountSnapshot = await firestore
          .collection("elaka_users")
          .doc(String(binding.get("authUid")))
          .get();
        const account = accountSnapshot.exists ? accountSnapshot.data() as UserDoc : null;
        if (!account || account.deviceId !== input.deviceId) {
          return { authenticated: false as const, deviceBound: false, boundMaskedPhone: null, user: null };
        }
        return {
          authenticated: false as const,
          deviceBound: true,
          boundMaskedPhone: account.maskedPhone || maskBangladeshPhone(account.phone),
          user: null,
        };
      }),

    logout: publicProcedure.mutation(() => ({ success: true as const })),

    me: elakaProtectedProcedure.query(async ({ ctx }) => {
      const firestore = requireFirestore();
      const account = ctx.elakaUser as UserDoc;
      const neighborhoods = await neighborhoodsById(firestore, [
        account.primaryNeighborhoodId,
        ...(account.secondaryNeighborhoodId ? [account.secondaryNeighborhoodId] : []),
      ]);
      return profile(account, neighborhoods);
    }),

    updateProfile: elakaProtectedProcedure
      .input(z.object({ displayName: z.string().trim().min(2).max(60) }))
      .mutation(async ({ ctx, input }) => {
        const firestore = requireFirestore();
        const userRef = firestore.collection("elaka_users").doc(ctx.firebaseAuthUser.uid);
        await userRef.update({ displayName: input.displayName, updatedAt: new Date() });
        const snapshot = await userRef.get();
        const account = snapshot.data() as UserDoc;
        const neighborhoods = await neighborhoodsById(firestore, [
          account.primaryNeighborhoodId,
          ...(account.secondaryNeighborhoodId ? [account.secondaryNeighborhoodId] : []),
        ]);
        return profile(account, neighborhoods);
      }),

    deleteAccount: elakaProtectedProcedure.mutation(async ({ ctx }) => {
      const firestore = requireFirestore();
      const account = ctx.elakaUser as UserDoc;
      const uid = account.id;
      const authUid = ctx.firebaseAuthUser.uid;
      const collections = [
        "listings",
        "community_posts",
        "local_places",
        "chat_threads",
        "chat_requests",
        "chat_request_guards",
        "chat_request_thread_guards",
        "listing_thread_guards",
        "listing_favorites",
        "community_likes",
        "community_comments",
        "user_blocks",
        "user_reports",
        "elaka_sessions",
        "phone_otps",
      ];
      const snapshots = await Promise.all(collections.map((name) => firestore.collection(name).get()));
      const byCollection = new Map(collections.map((name, index) => [name, snapshots[index]!]));
      const listings = byCollection.get("listings")!.docs.filter((document) => document.get("sellerId") === uid);
      const posts = byCollection.get("community_posts")!.docs.filter((document) => document.get("authorId") === uid);
      const threads = byCollection.get("chat_threads")!.docs.filter((document) =>
        document.get("buyerId") === uid || document.get("sellerId") === uid,
      );
      const listingIds = new Set(listings.map((document) => Number(document.get("id"))));
      const postIds = new Set(posts.map((document) => Number(document.get("id"))));
      const threadIds = new Set(threads.map((document) => Number(document.get("id"))));
      const removedRequests = byCollection.get("chat_requests")!.docs.filter((document) =>
        document.get("requesterId") === uid || document.get("recipientId") === uid,
      );
      const requestIds = new Set(removedRequests.map((document) => Number(document.get("id"))));
      const requestGuardIds = new Set(removedRequests.map((document) =>
        `${document.get("requesterId")}_${document.get("recipientId")}`,
      ));
      const messages = await firestore.collection("chat_messages").get();
      const mediaPaths = new Set<string>();
      for (const listing of listings) if (typeof listing.get("imagePath") === "string" && listing.get("imagePath").startsWith("media/")) mediaPaths.add(listing.get("imagePath"));
      for (const post of posts) if (typeof post.get("imageUrl") === "string" && post.get("imageUrl").startsWith("media/")) mediaPaths.add(post.get("imageUrl"));
      for (const message of messages.docs) {
        if (!threadIds.has(Number(message.get("threadId")))) continue;
        const path = message.get("imageUrl");
        if (typeof path === "string" && path.startsWith("media/")) mediaPaths.add(path);
      }
      for (const [collection, snapshot] of byCollection) {
        const filtered = snapshot.docs.filter((document) => {
          const data = document.data();
          if (collection === "listings") return data.sellerId === uid;
          if (collection === "community_posts") return data.authorId === uid;
          if (collection === "local_places") return data.addedByUserId === uid;
          if (collection === "chat_threads") return threadIds.has(Number(data.id));
          if (collection === "chat_requests") return data.requesterId === uid || data.recipientId === uid;
          if (collection === "chat_request_guards") return requestGuardIds.has(document.id);
          if (collection === "chat_request_thread_guards") return requestIds.has(Number(document.id));
          if (collection === "listing_thread_guards") return data.buyerId === uid || listingIds.has(Number(data.listingId));
          if (collection === "listing_favorites") return data.userId === uid || listingIds.has(Number(data.listingId));
          if (collection === "community_likes") return data.userId === uid || postIds.has(Number(data.postId));
          if (collection === "community_comments") return data.authorId === uid || postIds.has(Number(data.postId));
          if (collection === "user_blocks") return data.blockerId === uid || data.blockedId === uid;
          if (collection === "user_reports") return data.reporterId === uid || (data.targetType === "user" && data.targetId === uid) ||
            (data.targetType === "listing" && listingIds.has(Number(data.targetId))) ||
            (data.targetType === "post" && postIds.has(Number(data.targetId))) ||
            (data.targetType === "chat" && threadIds.has(Number(data.targetId)));
          if (collection === "elaka_sessions") return data.userId === uid;
          if (collection === "phone_otps") return data.deviceId === account.deviceId || data.phone === account.phone;
          return false;
        });
        await deleteDocs(firestore, filtered.map((document) => document.ref));
      }
      await deleteDocs(
        firestore,
        messages.docs
          .filter((document) => threadIds.has(Number(document.get("threadId"))))
          .map((document) => document.ref),
      );

      await Promise.all([
        deleteFirebaseStoragePrefix(`media/listings/${authUid}/`),
        deleteFirebaseStoragePrefix(`media/community/${authUid}/`),
        deleteFirebaseStoragePrefix(`media/users/${authUid}/`),
        ...[...threadIds].map((threadId) => deleteFirebaseStoragePrefix(`media/chat/${threadId}/`)),
      ]);
      await firestore.collection("elaka_phone_bindings").doc(hashIndex(account.phone)).delete();
      await firestore.collection("elaka_device_bindings").doc(hashIndex(account.deviceId)).delete();
      await firestore.collection("elaka_users").doc(authUid).delete();
      await getFirebaseAdmin().auth.deleteUser(authUid);
      return { deleted: true as const, mediaDeleteAttempts: mediaPaths.size, mediaDeleteFailures: 0 };
    }),
  }),

  neighborhoods: router({
    list: publicProcedure
      .input(z.object({ search: z.string().optional() }).optional())
      .query(async ({ input }) => {
        const firestore = requireFirestore();
        await ensureFirestoreNeighborhoods(firestore);
        const rows = (await allDocs<NeighborhoodDoc>(firestore, "neighborhoods"))
          .sort((a, b) => a.id - b.id);
        const search = input?.search?.trim().toLowerCase();
        if (!search) return rows;
        return rows.filter((neighborhood) =>
          neighborhood.nameEn.toLowerCase().includes(search) ||
          neighborhood.nameBn.includes(search) ||
          neighborhood.city.toLowerCase().includes(search) ||
          neighborhood.zone.toLowerCase().includes(search),
        );
      }),

    nearbyOptions: publicProcedure
      .input(z.object({ primaryNeighborhoodId: z.number().int().positive() }))
      .query(async ({ input }) => {
        const firestore = requireFirestore();
        await ensureFirestoreNeighborhoods(firestore);
        const rows = await allDocs<NeighborhoodDoc>(firestore, "neighborhoods");
        const primary = rows.find((row) => row.id === input.primaryNeighborhoodId);
        if (!primary) throw new TRPCError({ code: "NOT_FOUND", message: "Primary neighborhood not found." });
        return rows
          .filter((row) => row.id !== primary.id)
          .map((row) => {
            const check = isEligibleSecondaryNeighborhood(primary, row);
            return { ...row, distanceKm: check.distanceKm, eligible: check.eligible };
          })
          .filter((row) => row.eligible)
          .sort((a, b) => a.distanceKm - b.distanceKm);
      }),

    nearest: publicProcedure
      .input(z.object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180),
        skipExternalGeocode: z.boolean().optional(),
      }))
      .query(async ({ input }) => {
        const firestore = requireFirestore();
        await ensureFirestoreNeighborhoods(firestore);
        const rows = await allDocs<NeighborhoodDoc>(firestore, "neighborhoods");
        const ranked = rows
          .map((row) => ({ ...row, distanceKm: haversineDistanceKm(input.lat, input.lng, row.lat, row.lng) }))
          .sort((a, b) => a.distanceKm - b.distanceKm);
        const nearest = ranked[0] ?? null;
        const within8km = nearest
          ? ranked.filter((row) => row.id !== nearest.id)
            .filter((row) => haversineDistanceKm(nearest.lat, nearest.lng, row.lat, row.lng) <= MAX_SECONDARY_NEIGHBORHOOD_KM)
          : [];
        const detectedAreaLabel = input.skipExternalGeocode
          ? null
          : await reverseGeocodeAreaLabel(input.lat, input.lng);
        return {
          nearest,
          within8km,
          isInBangladesh: input.lat >= 20.5 && input.lat <= 26.7 && input.lng >= 88.0 && input.lng <= 92.8,
          detectedAreaLabel: detectedAreaLabel ?? (
            nearest && nearest.distanceKm <= 15
              ? `${nearest.nameEn}, ${nearest.city}`
              : `${input.lat.toFixed(4)}, ${input.lng.toFixed(4)}`
          ),
        };
      }),

    update: elakaProtectedProcedure
      .input(z.object({
        primaryNeighborhoodId: z.number().int().positive(),
        secondaryNeighborhoodId: z.number().int().positive().nullable(),
        activeScope: z.enum(["primary", "secondary", "both"]),
      }))
      .mutation(async ({ ctx, input }) => {
        const firestore = requireFirestore();
        await ensureFirestoreNeighborhoods(firestore);
        const neighborhoodMap = await neighborhoodsById(firestore, [
          input.primaryNeighborhoodId,
          ...(input.secondaryNeighborhoodId ? [input.secondaryNeighborhoodId] : []),
        ]);
        const primary = neighborhoodMap.get(input.primaryNeighborhoodId);
        if (!primary) throw new TRPCError({ code: "BAD_REQUEST", message: "Primary neighborhood not found." });
        if (input.secondaryNeighborhoodId !== null) {
          const secondary = neighborhoodMap.get(input.secondaryNeighborhoodId);
          if (!secondary) throw new TRPCError({ code: "BAD_REQUEST", message: "Secondary neighborhood not found." });
          if (!isEligibleSecondaryNeighborhood(primary, secondary).eligible) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: `Please pick a nearby neighborhood within ${MAX_SECONDARY_NEIGHBORHOOD_KM} km of ${primary.nameEn}.`,
            });
          }
        }
        const activeScope = input.secondaryNeighborhoodId === null && input.activeScope !== "primary"
          ? "primary"
          : input.activeScope;
        const userRef = firestore.collection("elaka_users").doc(ctx.firebaseAuthUser.uid);
        await userRef.update({
          primaryNeighborhoodId: input.primaryNeighborhoodId,
          secondaryNeighborhoodId: input.secondaryNeighborhoodId,
          activeScope,
          updatedAt: new Date(),
        });
        const snapshot = await userRef.get();
        return profile(snapshot.data() as UserDoc, neighborhoodMap);
      }),
  }),

  media: router({
    uploadImage: elakaProtectedProcedure
      .input(z.object({
        base64Data: z.string().min(20),
        contentType: mediaTypeSchema,
        fileName: z.string().max(120).optional(),
        maxBytes: z.number().int().min(100_000).max(MAX_IMAGE_BYTES).optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const user = ctx.elakaUser!;
        await enforceRateLimit(ctx.req, ctx.res, "media-upload", { userId: user.id, deviceId: user.deviceId }, { limit: 20, windowMs: 60 * 60 * 1000 });
        const encoded = input.base64Data.replace(/^data:image\/(?:jpeg|png|webp);base64,/i, "");
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid image data." });
        }
        const bytes = Buffer.from(encoded, "base64");
        const contentType = input.contentType as FirebaseImageContentType;
        const maxBytes = input.maxBytes ?? MAX_IMAGE_BYTES;
        if (bytes.byteLength > maxBytes || bytes.byteLength > MAX_IMAGE_BYTES) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: maxBytes < 1024 * 1024
              ? `Compressed image must be ${(maxBytes / 1024).toFixed(0)} KB or smaller.`
              : "Image must be 5 MB or smaller.",
          });
        }
        if (!isImageBytes(bytes, contentType)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "The selected file is not a valid image." });
        }
        return uploadStagedFirebaseImage(ctx.firebaseAuthUser.uid, bytes, contentType, maxBytes);
      }),
  }),

  listings: router({
        feed: elakaProtectedProcedure
          .input(z.object({
            scope: z.enum(["primary", "secondary", "both"]).optional(),
            limit: z.number().int().min(1).max(100).default(50),
            category: z.string().optional(),
            search: z.string().optional(),
            maxPrice: z.number().int().positive().optional(),
            freeOnly: z.boolean().optional(),
            mineOnly: z.boolean().optional(),
            savedOnly: z.boolean().optional(),
          }).optional())
          .query(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const user = ctx.elakaUser as UserDoc;
            const allNeighborhoods = await allDocs<NeighborhoodDoc>(firestore, "neighborhoods");
            const neighborhoodMap = new Map(allNeighborhoods.map((row) => [row.id, row]));
            const origin = neighborhoodMap.get(user.primaryNeighborhoodId) ?? allNeighborhoods[0];
            const scopeIds = targetNeighborhoodIds(user, input?.scope);
            const [allListings, allUsers, allFavorites, allThreads, blocked] = await Promise.all([
              allDocs<ListingDoc>(firestore, "listings"),
              allDocs<UserDoc>(firestore, "elaka_users"),
              allDocs<ListingFavoriteDoc>(firestore, "listing_favorites"),
              allDocs<ListingThreadDoc>(firestore, "chat_threads"),
              blockedIds(firestore, user.id),
            ]);
            const savedIds = new Set(allFavorites.filter((row) => row.userId === user.id).map((row) => Number(row.listingId)));
            const favoriteCounts = new Map<number, number>();
            for (const favorite of allFavorites) {
              const id = Number(favorite.listingId);
              favoriteCounts.set(id, (favoriteCounts.get(id) ?? 0) + 1);
            }
            const chatCounts = new Map<number, number>();
            for (const thread of allThreads) {
              if (typeof thread.listingId === "number") {
                chatCounts.set(thread.listingId, (chatCounts.get(thread.listingId) ?? 0) + 1);
              }
            }
            const userMap = new Map(allUsers.map((row) => [row.id, row]));
            let rows = allListings.filter((item) => {
              if (input?.mineOnly) return item.sellerId === user.id;
              if (input?.savedOnly) return savedIds.has(item.id);
              return scopeIds.includes(item.neighborhoodId) && !blocked.has(item.sellerId);
            });
            if (input?.category && input.category !== "all") {
              rows = rows.filter((item) => input.category === "free"
                ? item.isFree || item.category === "free"
                : item.category === input.category);
            }
            if (input?.freeOnly) rows = rows.filter((item) => item.isFree);
            if (input?.maxPrice) rows = rows.filter((item) => item.priceBdt <= input.maxPrice!);
            if (input?.search?.trim()) {
              const search = input.search.trim().toLowerCase();
              rows = rows.filter((item) =>
                item.title.toLowerCase().includes(search) ||
                item.description.toLowerCase().includes(search) ||
                item.meetupLandmark.toLowerCase().includes(search),
              );
            }
            rows.sort((a, b) => dateSort(b.createdAt) - dateSort(a.createdAt) || b.id - a.id);
            rows = rows.slice(0, Math.min(input?.limit ?? DEFAULT_FEED_PAGE_SIZE, MAX_FEED_PAGE_SIZE));
            return Promise.all(rows.map(async (item) => {
              const itemNeighborhood = neighborhoodMap.get(item.neighborhoodId);
              const seller = userMap.get(item.sellerId);
              const signed = await getSignedImage(item);
              return {
                ...signed,
                createdAt: dateValue(item.createdAt),
                updatedAt: dateValue(item.updatedAt),
                neighborhoodNameEn: itemNeighborhood?.nameEn ?? "Dhaka",
                neighborhoodNameBn: itemNeighborhood?.nameBn ?? "ঢাকা",
                distanceKm: origin && itemNeighborhood
                  ? haversineDistanceKm(origin.lat, origin.lng, itemNeighborhood.lat, itemNeighborhood.lng)
                  : 0.5,
                isInConnectedArea: scopeIds.includes(item.neighborhoodId),
                sellerName: seller?.displayName ?? "Verified Neighbor",
                sellerTrustTenths: seller?.trustScoreTenths ?? 365,
                sellerAvatarColor: seller?.avatarColor ?? "#2C99D6",
                favoritesCount: favoriteCounts.get(item.id) ?? 0,
                chatsCount: chatCounts.get(item.id) ?? 0,
                isFavorited: savedIds.has(item.id),
              };
            }));
          }),

        byId: elakaProtectedProcedure
          .input(z.object({ id: z.number().int().positive() }))
          .query(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const item = await getByNumericId<ListingDoc>(firestore, "listings", input.id);
            if (!item) throw new TRPCError({ code: "NOT_FOUND", message: "Listing not found." });
            const user = ctx.elakaUser as UserDoc;
            if (item.sellerId !== user.id && await isBlocked(firestore, user.id, item.sellerId)) {
              throw new TRPCError({ code: "NOT_FOUND", message: "Listing not found." });
            }
            const ref = firestore.collection("listings").doc(String(item.id));
            const viewsCount = await firestore.runTransaction(async (transaction) => {
              const snapshot = await transaction.get(ref);
              if (!snapshot.exists) throw new TRPCError({ code: "NOT_FOUND", message: "Listing not found." });
              const next = Number(snapshot.get("viewsCount") ?? 0) + 1;
              transaction.update(ref, { viewsCount: next });
              return next;
            });
            const [neighborhoodMap, seller, favorites, threads, listingGuard] = await Promise.all([
              neighborhoodsById(firestore, [user.primaryNeighborhoodId, item.neighborhoodId]),
              userById(firestore, item.sellerId),
              firestore.collection("listing_favorites").where("listingId", "==", item.id).get(),
              firestore.collection("chat_threads")
                .where("listingId", "==", item.id)
                .where("buyerId", "==", user.id)
                .limit(1)
                .get(),
              firestore.collection("listing_thread_guards").doc(`${item.id}_${user.id}`).get(),
            ]);
            let existingThreadId: number | null = null;
            if (!threads.empty) {
              const candidate = threads.docs[0]!.data();
              try {
                await acceptedRequestForThread(firestore, candidate);
                existingThreadId = Number(candidate.id);
              } catch (error) {
                if (!(error instanceof TRPCError) || error.code !== "FORBIDDEN") throw error;
              }
            }
            let existingRequestId: number | null = null;
            if (listingGuard.exists) {
              const requestId = Number(listingGuard.get("requestId"));
              const request = await firestore.collection("chat_requests").doc(String(requestId)).get();
              if (
                request.exists &&
                request.get("status") === "pending" &&
                request.get("listingId") === item.id
              ) {
                existingRequestId = requestId;
              }
            }
            const origin = neighborhoodMap.get(user.primaryNeighborhoodId);
            const itemNeighborhood = neighborhoodMap.get(item.neighborhoodId);
            const signed = await getSignedImage(item);
            return {
              ...signed,
              viewsCount,
              createdAt: dateValue(item.createdAt),
              updatedAt: dateValue(item.updatedAt),
              neighborhoodNameEn: itemNeighborhood?.nameEn ?? "Dhaka",
              neighborhoodNameBn: itemNeighborhood?.nameBn ?? "ঢাকা",
              distanceKm: origin && itemNeighborhood
                ? haversineDistanceKm(origin.lat, origin.lng, itemNeighborhood.lat, itemNeighborhood.lng)
                : 0.4,
              seller: publicUser(seller),
              favoritesCount: favorites.size,
              isFavorited: favorites.docs.some((document) => document.get("userId") === user.id),
              isOwner: item.sellerId === user.id,
              existingThreadId,
              existingRequestId,
            };
          }),

        create: elakaProtectedProcedure
          .input(z.object({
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
          }))
          .mutation(async ({ ctx, input }) => {
            const user = ctx.elakaUser as UserDoc;
            await enforceRateLimit(ctx.req, ctx.res, "listing-create", { userId: user.id, deviceId: user.deviceId }, { limit: 10, windowMs: 60 * 60 * 1000 });
            const firestore = requireFirestore();
            requireConnectedNeighborhood(user, input.neighborhoodId);
            const imagePath = requireStagedImagePath(input.imageUrl, ctx.firebaseAuthUser.uid);
            const id = await allocateNumericId(firestore, "listings");
            const finalPath = imagePath
              ? `media/listings/${ctx.firebaseAuthUser.uid}/${id}/image`
              : null;
            if (imagePath && finalPath) {
              await promoteStagedFirebaseImage(ctx.firebaseAuthUser.uid, imagePath, finalPath);
            }
            const now = new Date();
            const record: ListingDoc = {
              id,
              sellerId: user.id,
              sellerAuthUid: ctx.firebaseAuthUser.uid,
              neighborhoodId: input.neighborhoodId,
              title: input.title,
              description: input.description,
              category: input.isFree ? "free" : input.category,
              priceBdt: input.isFree ? 0 : input.priceBdt,
              isFree: input.isFree,
              isNegotiable: input.isFree ? false : input.isNegotiable,
              condition: input.condition,
              status: "available",
              imagePath: finalPath,
              imageCount: finalPath ? 1 : 0,
              meetupLandmark: input.meetupLandmark,
              viewsCount: 0,
              createdAt: now,
              updatedAt: now,
            };
            try {
              await firestore.runTransaction(async (transaction) => {
                const userRef = firestore.collection("elaka_users").doc(ctx.firebaseAuthUser.uid);
                const [listingSnapshot, userSnapshot] = await Promise.all([
                  transaction.get(firestore.collection("listings").doc(String(id))),
                  transaction.get(userRef),
                ]);
                if (listingSnapshot.exists) throw new TRPCError({ code: "CONFLICT", message: "Listing already exists." });
                if (!userSnapshot.exists) throw new TRPCError({ code: "UNAUTHORIZED", message: "Account not found." });
                const currentTrust = Number(userSnapshot.get("trustScoreTenths") ?? 365);
                transaction.create(firestore.collection("listings").doc(String(id)), record);
                transaction.update(userRef, { trustScoreTenths: Math.min(999, currentTrust + 1), updatedAt: now });
              });
            } catch (error) {
              if (finalPath) await deleteFirebaseStoragePath(finalPath);
              throw error;
            }
            return { id };
          }),

        updateStatus: elakaProtectedProcedure
          .input(z.object({
            id: z.number().int().positive(),
            status: z.enum(["available", "reserved", "sold"]),
          }))
          .mutation(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const listingRef = firestore.collection("listings").doc(String(input.id));
            await firestore.runTransaction(async (transaction) => {
              const [listingSnapshot, userSnapshot] = await Promise.all([
                transaction.get(listingRef),
                transaction.get(firestore.collection("elaka_users").doc(ctx.firebaseAuthUser.uid)),
              ]);
              if (!listingSnapshot.exists) throw new TRPCError({ code: "NOT_FOUND", message: "Listing not found." });
              if (listingSnapshot.get("sellerAuthUid") !== ctx.firebaseAuthUser.uid ||
                  listingSnapshot.get("sellerId") !== ctx.elakaUser!.id) {
                throw new TRPCError({ code: "FORBIDDEN", message: "Only the seller can update status." });
              }
              const previousStatus = listingSnapshot.get("status");
              transaction.update(listingRef, { status: input.status, updatedAt: new Date() });
              if (input.status === "sold" && previousStatus !== "sold" && userSnapshot.exists) {
                transaction.update(userSnapshot.ref, {
                  trustScoreTenths: Math.min(999, Number(userSnapshot.get("trustScoreTenths") ?? 365) + 3),
                  updatedAt: new Date(),
                });
              }
            });
            return { ok: true, status: input.status };
          }),

        delete: elakaProtectedProcedure
          .input(z.object({ id: z.number().int().positive() }))
          .mutation(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const listingRef = firestore.collection("listings").doc(String(input.id));
            const [snapshot, favorites] = await Promise.all([
              listingRef.get(),
              firestore.collection("listing_favorites").where("listingId", "==", input.id).get(),
            ]);
            if (!snapshot.exists) throw new TRPCError({ code: "NOT_FOUND", message: "Listing not found." });
            if (snapshot.get("sellerAuthUid") !== ctx.firebaseAuthUser.uid ||
                snapshot.get("sellerId") !== ctx.elakaUser!.id) {
              throw new TRPCError({ code: "FORBIDDEN", message: "Only the seller can delete this listing." });
            }
            const imagePath = snapshot.get("imagePath");
            await deleteDocs(firestore, favorites.docs.map((document) => document.ref));
            await listingRef.delete();
            if (typeof imagePath === "string" && imagePath.startsWith("media/")) {
              await deleteFirebaseStoragePath(imagePath);
            }
            return { ok: true };
          }),

        toggleFavorite: elakaProtectedProcedure
          .input(z.object({ listingId: z.number().int().positive() }))
          .mutation(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const user = ctx.elakaUser!;
            const listingRef = firestore.collection("listings").doc(String(input.listingId));
            const favoriteRef = firestore.collection("listing_favorites").doc(`${user.id}_${input.listingId}`);
            return firestore.runTransaction(async (transaction) => {
              const [listingSnapshot, favoriteSnapshot] = await Promise.all([
                transaction.get(listingRef),
                transaction.get(favoriteRef),
              ]);
              if (!listingSnapshot.exists) throw new TRPCError({ code: "NOT_FOUND", message: "Listing not found." });
              if (favoriteSnapshot.exists) {
                transaction.delete(favoriteRef);
                return { isFavorited: false };
              }
              transaction.create(favoriteRef, {
                id: `${user.id}_${input.listingId}`,
                userId: user.id,
                userAuthUid: ctx.firebaseAuthUser.uid,
                listingId: input.listingId,
                createdAt: new Date(),
              });
              return { isFavorited: true };
            });
          }),
  }),

  community: router({
    feed: elakaProtectedProcedure
          .input(z.object({
            scope: z.enum(["primary", "secondary", "both"]).optional(),
            limit: z.number().int().min(1).max(100).default(50),
            topic: z.string().optional(),
            mineOnly: z.boolean().optional(),
          }).optional())
          .query(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const user = ctx.elakaUser as UserDoc;
            const [posts, neighborhoods, users, likes, comments, blocked] = await Promise.all([
              allDocs<PostDoc>(firestore, "community_posts"),
              allDocs<NeighborhoodDoc>(firestore, "neighborhoods"),
              allDocs<UserDoc>(firestore, "elaka_users"),
              allDocs<CommunityLikeDoc>(firestore, "community_likes"),
              allDocs<CommunityCommentDoc>(firestore, "community_comments"),
              blockedIds(firestore, user.id),
            ]);
            const neighborhoodMap = new Map(neighborhoods.map((row) => [row.id, row]));
            const userMap = new Map(users.map((row) => [row.id, row]));
            const origin = neighborhoodMap.get(user.primaryNeighborhoodId) ?? neighborhoods[0];
            const scopeIds = targetNeighborhoodIds(user, input?.scope);
            const myLikes = new Set(likes.filter((like) => like.userId === user.id).map((like) => Number(like.postId)));
            const likeCounts = new Map<number, number>();
            const commentCounts = new Map<number, number>();
            for (const like of likes) {
              const id = Number(like.postId);
              likeCounts.set(id, (likeCounts.get(id) ?? 0) + 1);
            }
            for (const comment of comments) {
              const id = Number(comment.postId);
              commentCounts.set(id, (commentCounts.get(id) ?? 0) + 1);
            }
            let rows = posts.filter((post) => input?.mineOnly
              ? post.authorId === user.id
              : scopeIds.includes(post.neighborhoodId) && !blocked.has(post.authorId));
            if (input?.topic && input.topic !== "all") rows = rows.filter((post) => post.topic === input.topic);
            rows.sort((a, b) => dateSort(b.createdAt) - dateSort(a.createdAt) || b.id - a.id);
            rows = rows.slice(0, Math.min(input?.limit ?? DEFAULT_FEED_PAGE_SIZE, MAX_FEED_PAGE_SIZE));
            return Promise.all(rows.map(async (post) => {
              const neighborhood = neighborhoodMap.get(post.neighborhoodId);
              const author = userMap.get(post.authorId);
              const signed = await getSignedImage(post);
              return {
                ...signed,
                createdAt: dateValue(post.createdAt),
                neighborhoodNameEn: neighborhood?.nameEn ?? "Dhaka",
                neighborhoodNameBn: neighborhood?.nameBn ?? "ঢাকা",
                distanceKm: origin && neighborhood
                  ? haversineDistanceKm(origin.lat, origin.lng, neighborhood.lat, neighborhood.lng)
                  : 0.4,
                authorName: author?.displayName ?? "Neighbor",
                authorAvatarColor: author?.avatarColor ?? "#2C99D6",
                authorTrustTenths: author?.trustScoreTenths ?? 365,
                likesCount: likeCounts.get(post.id) ?? 0,
                commentsCount: commentCounts.get(post.id) ?? 0,
                isLiked: myLikes.has(post.id),
              };
            }));
          }),

    byId: elakaProtectedProcedure
          .input(z.object({ id: z.number().int().positive() }))
          .query(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const post = await getByNumericId<PostDoc>(firestore, "community_posts", input.id);
            if (!post) throw new TRPCError({ code: "NOT_FOUND", message: "Community post not found." });
            const user = ctx.elakaUser as UserDoc;
            if (post.authorId !== user.id && await isBlocked(firestore, user.id, post.authorId)) {
              throw new TRPCError({ code: "NOT_FOUND", message: "Community post not found." });
            }
            const [neighborhoodMap, author, likes, comments, allUsers] = await Promise.all([
              neighborhoodsById(firestore, [user.primaryNeighborhoodId, post.neighborhoodId]),
              userById(firestore, post.authorId),
              firestore.collection("community_likes").where("postId", "==", post.id).get(),
              firestore.collection("community_comments").where("postId", "==", post.id).get(),
              allDocs<UserDoc>(firestore, "elaka_users"),
            ]);
            const neighborhood = neighborhoodMap.get(post.neighborhoodId);
            const origin = neighborhoodMap.get(user.primaryNeighborhoodId);
            const userMap = new Map(allUsers.map((row) => [row.id, row]));
            const signed = await getSignedImage(post);
            return {
              ...signed,
              createdAt: dateValue(post.createdAt),
              neighborhoodNameEn: neighborhood?.nameEn ?? "Dhaka",
              neighborhoodNameBn: neighborhood?.nameBn ?? "ঢাকা",
              distanceKm: origin && neighborhood
                ? haversineDistanceKm(origin.lat, origin.lng, neighborhood.lat, neighborhood.lng)
                : 0.4,
              authorName: author?.displayName ?? "Neighbor",
              authorAvatarColor: author?.avatarColor ?? "#2C99D6",
              authorTrustTenths: author?.trustScoreTenths ?? 365,
              likesCount: likes.size,
              isLiked: likes.docs.some((document) => document.get("userId") === user.id),
              comments: await Promise.all(comments.docs
                .map((document) => document.data() as {
                  id: number;
                  authorId: number;
                  body: string;
                  createdAt: unknown;
                })
                .sort((a, b) => dateSort(a.createdAt) - dateSort(b.createdAt) || Number(a.id) - Number(b.id))
                .map(async (comment) => {
                  const commentAuthor = userMap.get(Number(comment.authorId));
                  return {
                    ...comment,
                    createdAt: dateValue(comment.createdAt),
                    authorName: commentAuthor?.displayName ?? "Neighbor",
                    authorAvatarColor: commentAuthor?.avatarColor ?? "#2C99D6",
                    authorTrustTenths: commentAuthor?.trustScoreTenths ?? 365,
                  };
                })),
            };
          }),

    create: elakaProtectedProcedure
          .input(z.object({
            topic: z.string().min(2).max(40),
            title: z.string().trim().min(3).max(160),
            body: z.string().trim().min(6).max(2000),
            neighborhoodId: z.number().int().positive(),
            imageUrl: z.string().max(512).nullable().optional(),
          }))
          .mutation(async ({ ctx, input }) => {
            const user = ctx.elakaUser as UserDoc;
            await enforceRateLimit(ctx.req, ctx.res, "community-create", { userId: user.id, deviceId: user.deviceId }, { limit: 10, windowMs: 60 * 60 * 1000 });
            requireConnectedNeighborhood(user, input.neighborhoodId);
            const firestore = requireFirestore();
            const imagePath = requireStagedImagePath(input.imageUrl, ctx.firebaseAuthUser.uid);
            const id = await allocateNumericId(firestore, "community_posts");
            const finalPath = imagePath
              ? `media/community/${ctx.firebaseAuthUser.uid}/${id}/image`
              : null;
            if (imagePath && finalPath) {
              await promoteStagedFirebaseImage(ctx.firebaseAuthUser.uid, imagePath, finalPath);
            }
            const now = new Date();
            const post: PostDoc = {
              id,
              authorId: user.id,
              authorAuthUid: ctx.firebaseAuthUser.uid,
              neighborhoodId: input.neighborhoodId,
              topic: input.topic,
              title: input.title,
              body: input.body,
              imageUrl: finalPath,
              imageCount: finalPath ? 1 : 0,
              createdAt: now,
              updatedAt: now,
            };
            let unlockedFirstBadge = false;
            try {
              await firestore.runTransaction(async (transaction) => {
                const userRef = firestore.collection("elaka_users").doc(ctx.firebaseAuthUser.uid);
                const [postSnapshot, userSnapshot] = await Promise.all([
                  transaction.get(firestore.collection("community_posts").doc(String(id))),
                  transaction.get(userRef),
                ]);
                if (postSnapshot.exists) throw new TRPCError({ code: "CONFLICT", message: "Post already exists." });
                if (!userSnapshot.exists) throw new TRPCError({ code: "UNAUTHORIZED", message: "Account not found." });
                const alreadyUnlocked = userSnapshot.get("firstBadgeUnlocked") === true;
                unlockedFirstBadge = !alreadyUnlocked;
                transaction.create(firestore.collection("community_posts").doc(String(id)), post);
                transaction.update(userRef, {
                  firstBadgeUnlocked: true,
                  trustScoreTenths: Math.min(999, Number(userSnapshot.get("trustScoreTenths") ?? 365) + (alreadyUnlocked ? 0 : 2)),
                  updatedAt: now,
                });
              });
            } catch (error) {
              if (finalPath) await deleteFirebaseStoragePath(finalPath);
              throw error;
            }
            return { id, unlockedFirstBadge };
          }),

    toggleLike: elakaProtectedProcedure
          .input(z.object({ postId: z.number().int().positive() }))
          .mutation(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const user = ctx.elakaUser!;
            const postRef = firestore.collection("community_posts").doc(String(input.postId));
            const likeRef = firestore.collection("community_likes").doc(`${user.id}_${input.postId}`);
            return firestore.runTransaction(async (transaction) => {
              const [postSnapshot, likeSnapshot] = await Promise.all([
                transaction.get(postRef),
                transaction.get(likeRef),
              ]);
              if (!postSnapshot.exists) throw new TRPCError({ code: "NOT_FOUND", message: "Community post not found." });
              if (likeSnapshot.exists) {
                transaction.delete(likeRef);
                return { isLiked: false };
              }
              transaction.create(likeRef, {
                id: `${user.id}_${input.postId}`,
                userId: user.id,
                userAuthUid: ctx.firebaseAuthUser.uid,
                postId: input.postId,
                createdAt: new Date(),
              });
              return { isLiked: true };
            });
          }),

    addComment: elakaProtectedProcedure
          .input(z.object({
            postId: z.number().int().positive(),
            body: z.string().trim().min(1).max(1000),
          }))
          .mutation(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const user = ctx.elakaUser!;
            const id = await allocateNumericId(firestore, "community_comments");
            const now = new Date();
            let unlockedFirstBadge = false;
            await firestore.runTransaction(async (transaction) => {
              const userRef = firestore.collection("elaka_users").doc(ctx.firebaseAuthUser.uid);
              const [postSnapshot, userSnapshot] = await Promise.all([
                transaction.get(firestore.collection("community_posts").doc(String(input.postId))),
                transaction.get(userRef),
              ]);
              if (!postSnapshot.exists) throw new TRPCError({ code: "NOT_FOUND", message: "Community post not found." });
              if (!userSnapshot.exists) throw new TRPCError({ code: "UNAUTHORIZED", message: "Account not found." });
              const alreadyUnlocked = userSnapshot.get("firstBadgeUnlocked") === true;
              unlockedFirstBadge = !alreadyUnlocked;
              transaction.create(firestore.collection("community_comments").doc(String(id)), {
                id,
                postId: input.postId,
                authorId: user.id,
                authorAuthUid: ctx.firebaseAuthUser.uid,
                body: input.body,
                createdAt: now,
              });
              if (!alreadyUnlocked) {
                transaction.update(userRef, {
                  firstBadgeUnlocked: true,
                  trustScoreTenths: Math.min(999, Number(userSnapshot.get("trustScoreTenths") ?? 365) + 2),
                  updatedAt: now,
                });
              }
            });
            return { id, unlockedFirstBadge };
          }),
  }),

  places: router({
    mapConfig: publicProcedure.query(() => ({ jsApiUrl: getBrowserGoogleMapsJsUrl() })),

    list: elakaProtectedProcedure
          .input(z.object({
            scope: z.enum(["primary", "secondary", "both"]).optional(),
            category: z.string().optional(),
            userLat: z.number().min(-90).max(90).optional(),
            userLng: z.number().min(-180).max(180).optional(),
          }).optional())
          .query(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const user = ctx.elakaUser as UserDoc;
            const [places, neighborhoods] = await Promise.all([
              allDocs<PlaceDoc>(firestore, "local_places"),
              allDocs<NeighborhoodDoc>(firestore, "neighborhoods"),
            ]);
            const neighborhoodMap = new Map(neighborhoods.map((row) => [row.id, row]));
            const origin = neighborhoodMap.get(user.primaryNeighborhoodId) ?? neighborhoods[0];
            const refLat = input?.userLat ?? origin?.lat ?? 0;
            const refLng = input?.userLng ?? origin?.lng ?? 0;
            const scopeIds = targetNeighborhoodIds(user, input?.scope);
            return places
              .filter((place) => scopeIds.includes(place.neighborhoodId))
              .filter((place) => !input?.category || input.category === "all" || place.category === input.category)
              .map((place) => {
                const neighborhood = neighborhoodMap.get(place.neighborhoodId);
                return {
                  ...place,
                  createdAt: dateValue(place.createdAt),
                  neighborhoodNameEn: neighborhood?.nameEn ?? "Dhaka",
                  neighborhoodNameBn: neighborhood?.nameBn ?? "ঢাকা",
                  distanceKm: haversineDistanceKm(refLat, refLng, place.lat, place.lng),
                  source: "elaka_spot" as const,
                };
              })
              .sort((a, b) => a.distanceKm - b.distanceKm || a.id - b.id)
              .slice(0, MAX_FEED_PAGE_SIZE);
          }),

    discoverNearby: elakaProtectedProcedure
          .input(z.object({
            lat: z.number().min(-90).max(90).optional(),
            lng: z.number().min(-180).max(180).optional(),
            useLiveCoords: z.boolean().default(true),
            scope: z.enum(["primary", "secondary", "both"]).optional(),
            category: z.string().optional(),
            skipExternalFetch: z.boolean().optional(),
            limit: z.number().int().min(1).max(MAX_FEED_PAGE_SIZE).default(DEFAULT_FEED_PAGE_SIZE),
          }))
          .query(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const user = ctx.elakaUser as UserDoc;
            const [savedPlaces, neighborhoods] = await Promise.all([
              allDocs<PlaceDoc>(firestore, "local_places"),
              allDocs<NeighborhoodDoc>(firestore, "neighborhoods"),
            ]);
            const neighborhoodMap = new Map(neighborhoods.map((row) => [row.id, row]));
            const originNeighborhood = neighborhoodMap.get(user.primaryNeighborhoodId) ?? neighborhoods[0];
            if (!originNeighborhood) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Neighborhood catalog is unavailable." });
            const scopeIds = targetNeighborhoodIds(user, input.scope);
            const hasLive = input.useLiveCoords && typeof input.lat === "number" && typeof input.lng === "number";
            const originLat = hasLive ? input.lat! : originNeighborhood.lat;
            const originLng = hasLive ? input.lng! : originNeighborhood.lng;
            const detectedAreaLabel = hasLive && !input.skipExternalFetch
              ? await reverseGeocodeAreaLabel(originLat, originLng)
              : null;
            const elakaSpots = savedPlaces
              .filter((place) => scopeIds.includes(place.neighborhoodId))
              .map((place) => {
                const neighborhood = neighborhoodMap.get(place.neighborhoodId);
                return {
                  id: `elaka_${place.id}`,
                  dbId: place.id,
                  name: place.name,
                  category: place.category,
                  address: place.address,
                  openHours: place.openHours,
                  phoneHint: place.phoneHint,
                  description: place.description,
                  lat: place.lat,
                  lng: place.lng,
                  distanceKm: haversineDistanceKm(originLat, originLng, place.lat, place.lng),
                  ratingTenths: place.ratingTenths,
                  reviewsCount: place.reviewsCount,
                  neighborhoodId: place.neighborhoodId,
                  neighborhoodNameEn: neighborhood?.nameEn ?? "Dhaka",
                  neighborhoodNameBn: neighborhood?.nameBn ?? "ঢাকা",
                  source: "elaka_spot" as const,
                };
              })
              .filter((place) => !hasLive || place.distanceKm <= 12);
            const liveSpots = hasLive && !input.skipExternalFetch
              ? (await fetchLiveNearbyPlaces(originLat, originLng, detectedAreaLabel)).map((place) => ({
                  id: place.externalId,
                  dbId: null as number | null,
                  name: place.name,
                  category: place.category,
                  address: place.address,
                  openHours: place.openHours,
                  phoneHint: place.phoneHint,
                  description: place.description,
                  lat: place.lat,
                  lng: place.lng,
                  distanceKm: place.distanceKm,
                  ratingTenths: place.ratingTenths,
                  reviewsCount: place.reviewsCount,
                  neighborhoodId: user.primaryNeighborhoodId,
                  neighborhoodNameEn: place.neighborhoodNameEn,
                  neighborhoodNameBn: place.neighborhoodNameBn,
                  source: "live_map" as const,
                }))
              : [];
            let all = [...elakaSpots, ...liveSpots];
            if (input.category && input.category !== "all") {
              all = all.filter((place) => place.category === input.category);
            }
            all.sort((a, b) => a.distanceKm - b.distanceKm || String(a.id).localeCompare(String(b.id)));
            return {
              mode: hasLive ? "live" as const : "saved" as const,
              originLat,
              originLng,
              detectedAreaLabel: detectedAreaLabel ?? (
                hasLive
                  ? `Live GPS (${originLat.toFixed(4)}, ${originLng.toFixed(4)})`
                  : `${originNeighborhood.nameEn}, ${originNeighborhood.city}`
              ),
              places: all.slice(0, input.limit),
            };
          }),

    create: elakaProtectedProcedure
          .input(z.object({
            name: z.string().trim().min(2).max(140),
            category: z.string().min(2).max(40),
            address: z.string().trim().min(3).max(200),
            openHours: z.string().trim().min(2).max(80),
            phoneHint: z.string().trim().max(40).optional(),
            description: z.string().trim().min(6).max(800),
            neighborhoodId: z.number().int().positive(),
            lat: z.number().min(-90).max(90).optional(),
            lng: z.number().min(-180).max(180).optional(),
          }))
          .mutation(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const user = ctx.elakaUser as UserDoc;
            requireConnectedNeighborhood(user, input.neighborhoodId);
            const neighborhood = await getByNumericId<NeighborhoodDoc>(firestore, "neighborhoods", input.neighborhoodId);
            if (!neighborhood) throw new TRPCError({ code: "BAD_REQUEST", message: "Neighborhood not found." });
            const id = await allocateNumericId(firestore, "local_places");
            const now = new Date();
            const jitterLat = (Math.random() - 0.5) * 0.008;
            const jitterLng = (Math.random() - 0.5) * 0.008;
            await firestore.collection("local_places").doc(String(id)).create({
              id,
              neighborhoodId: input.neighborhoodId,
              addedByUserId: user.id,
              addedByAuthUid: ctx.firebaseAuthUser.uid,
              name: input.name,
              category: input.category,
              address: input.address,
              openHours: input.openHours,
              phoneHint: input.phoneHint || null,
              description: input.description,
              lat: input.lat ?? neighborhood.lat + jitterLat,
              lng: input.lng ?? neighborhood.lng + jitterLng,
              ratingTenths: 48,
              reviewsCount: 1,
              createdAt: now,
            });
            return { id };
          }),
  }),

  chats: router({
    list: elakaProtectedProcedure
          .input(z.object({
            limit: z.number().int().min(1).max(MAX_CHAT_PAGE_SIZE).default(DEFAULT_FEED_PAGE_SIZE),
          }).optional())
          .query(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const user = ctx.elakaUser as UserDoc;
            const threadsSnapshot = await firestore
              .collection("chat_threads")
              .where("memberAuthUids", "array-contains", ctx.firebaseAuthUser.uid)
              .get();
            const threadCandidates = threadsSnapshot.docs
              .map((document) => document.data())
              .filter((thread) =>
                (thread.buyerId === user.id || thread.sellerId === user.id) &&
                Number.isSafeInteger(thread.requestId) &&
                thread.requestId > 0,
              );
            const acceptedRequests = await docsByNumericIds<ChatRequestDoc>(
              firestore,
              "chat_requests",
              threadCandidates.map((thread) => thread.requestId),
            );
            const requestMap = new Map(acceptedRequests.map((request) => [request.id, request]));
            const threads = threadCandidates
              .filter((thread) => {
                const request = requestMap.get(thread.requestId);
                return request?.status === "accepted" &&
                  request.requesterId === thread.buyerId &&
                  request.recipientId === thread.sellerId &&
                  request.requesterAuthUid === thread.buyerAuthUid &&
                  request.recipientAuthUid === thread.sellerAuthUid &&
                  (request.listingId ?? null) === (thread.listingId ?? null);
              })
              .sort((a, b) => dateSort(b.lastMessageAt) - dateSort(a.lastMessageAt) || Number(b.id) - Number(a.id))
              .slice(0, Math.min(input?.limit ?? DEFAULT_FEED_PAGE_SIZE, MAX_CHAT_PAGE_SIZE));
            if (!threads.length) return [];
            const blocked = await blockedIds(firestore, user.id);
            const [listings, users, neighborhoods, messages] = await Promise.all([
              docsByNumericIds<ListingDoc>(firestore, "listings", threads.flatMap((thread) => typeof thread.listingId === "number" ? [thread.listingId] : [])),
              docsByNumericIds<UserDoc>(firestore, "elaka_users", threads.flatMap((thread) => [thread.buyerId, thread.sellerId])),
              allDocs<NeighborhoodDoc>(firestore, "neighborhoods"),
              allDocs<ChatMessageDoc>(firestore, "chat_messages"),
            ]);
            const listingMap = new Map(listings.map((row) => [row.id, row]));
            const userMap = new Map(users.map((row) => [row.id, row]));
            const neighborhoodMap = new Map(neighborhoods.map((row) => [row.id, row]));
            return Promise.all(threads
              .filter((thread) => !blocked.has(thread.buyerId === user.id ? thread.sellerId : thread.buyerId))
              .map(async (thread) => {
                const listing = typeof thread.listingId === "number" ? listingMap.get(thread.listingId) : undefined;
                const peerId = thread.buyerId === user.id ? thread.sellerId : thread.buyerId;
                const peer = userMap.get(peerId);
                const neighborhood = listing ? neighborhoodMap.get(listing.neighborhoodId) : null;
                const threadMessages = messages.filter((message) => message.threadId === thread.id);
                const unreadCount = threadMessages.filter((message) => message.senderId !== user.id && !message.isRead).length;
                const listingImage = listing ? await getSignedImage(listing) : null;
                return {
                  id: thread.id,
                  listingId: thread.listingId ?? 0,
                  requestId: thread.requestId ?? null,
                  listingTitle: listing?.title ?? (thread.requestId ? "Direct chat" : "Neighborhood Item"),
                  listingPriceBdt: listing?.priceBdt ?? 0,
                  listingIsFree: listing?.isFree ?? false,
                  listingStatus: listing?.status ?? "available",
                  listingImageUrl: listingImage?.imageUrl ?? null,
                  neighborhoodNameEn: neighborhood?.nameEn ?? "Dhaka",
                  peerName: peer?.displayName ?? "Neighbor",
                  peerAvatarColor: peer?.avatarColor ?? "#2C99D6",
                  peerTrustTenths: peer?.trustScoreTenths ?? 365,
                  lastMessageText: thread.lastMessageText || "Tap to start chatting about this item",
                  lastMessageAt: dateValue(thread.lastMessageAt),
                  unreadCount,
                };
              }));
          }),

    startOrGet: elakaProtectedProcedure
          .input(z.object({ listingId: z.number().int().positive() }))
          .mutation(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const user = ctx.elakaUser!;
            const listingRef = firestore.collection("listings").doc(String(input.listingId));
            await enforceRateLimit(
              ctx.req,
              ctx.res,
              "chat-request-send",
              { userId: user.id, deviceId: user.deviceId },
              { limit: 20, windowMs: 60 * 60 * 1000 },
            );
            return firestore.runTransaction(async (transaction) => {
              const listingSnapshot = await transaction.get(listingRef);
              if (!listingSnapshot.exists) {
                throw new TRPCError({ code: "NOT_FOUND", message: "Listing not found." });
              }
              const listing = listingSnapshot.data() as ListingDoc;
              if (listing.sellerId === user.id) {
                throw new TRPCError({
                  code: "BAD_REQUEST",
                  message: "This is your own listing. Neighbor inquiries will appear in your Chats tab.",
                });
              }

              const requestGuardRef = firestore.collection("chat_request_guards")
                .doc(`${user.id}_${listing.sellerId}`);
              const listingGuardRef = firestore.collection("listing_thread_guards")
                .doc(`${listing.id}_${user.id}`);
              const [requestGuardSnapshot, listingGuardSnapshot, sellerSnapshot, forwardBlock, reverseBlock] =
                await Promise.all([
                  transaction.get(requestGuardRef),
                  transaction.get(listingGuardRef),
                  transaction.get(firestore.collection("elaka_users").doc(listing.sellerAuthUid)),
                  transaction.get(firestore.collection("user_blocks").doc(`${user.id}_${listing.sellerId}`)),
                  transaction.get(firestore.collection("user_blocks").doc(`${listing.sellerId}_${user.id}`)),
                ]);
              if (
                !sellerSnapshot.exists ||
                sellerSnapshot.get("id") !== listing.sellerId ||
                sellerSnapshot.get("authUid") !== listing.sellerAuthUid
              ) {
                throw new TRPCError({ code: "NOT_FOUND", message: "Listing seller not found." });
              }
              if (forwardBlock.exists || reverseBlock.exists) {
                throw new TRPCError({
                  code: "FORBIDDEN",
                  message: "You cannot start a chat with this user.",
                });
              }

              if (listingGuardSnapshot.exists) {
                const requestId = Number(listingGuardSnapshot.get("requestId"));
                const requestSnapshot = await transaction.get(
                  firestore.collection("chat_requests").doc(String(requestId)),
                );
                if (requestSnapshot.exists) {
                  const request = requestSnapshot.data()!;
                  if (request.status === "pending") {
                    return { requestId, threadId: null, status: "pending" as const };
                  }
                  if (request.status === "accepted") {
                    const threadGuard = await transaction.get(
                      firestore.collection("chat_request_thread_guards").doc(String(requestId)),
                    );
                    if (threadGuard.exists) {
                      return {
                        requestId,
                        threadId: Number(threadGuard.get("threadId")),
                        status: "accepted" as const,
                      };
                    }
                  }
                }
                throw new TRPCError({
                  code: "CONFLICT",
                  message: "This listing chat request is no longer available.",
                });
              }
              if (requestGuardSnapshot.exists) {
                throw new TRPCError({
                  code: "CONFLICT",
                  message: "A chat request to this neighbor is already pending.",
                });
              }

              const requestId = await numericIdTransaction(transaction, firestore, "chat_requests");
              const now = new Date();
              transaction.create(firestore.collection("chat_requests").doc(String(requestId)), {
                id: requestId,
                requesterId: user.id,
                requesterAuthUid: ctx.firebaseAuthUser.uid,
                recipientId: listing.sellerId,
                recipientAuthUid: listing.sellerAuthUid,
                listingId: listing.id,
                status: "pending",
                initialMessage: null,
                createdAt: now,
                updatedAt: now,
              });
              transaction.create(requestGuardRef, { requestId });
              transaction.create(listingGuardRef, {
                requestId,
                listingId: listing.id,
                buyerId: user.id,
              });
              return { requestId, threadId: null, status: "pending" as const };
            });
          }),

    lookupUser: elakaProtectedProcedure
          .input(z.object({ publicUserId: z.string().trim().regex(/^ELK-\d{6}$/i) }))
          .query(async ({ ctx, input }) => {
            const user = ctx.elakaUser!;
            await enforceRateLimit(ctx.req, ctx.res, "chat-user-lookup", { userId: user.id, deviceId: user.deviceId }, { limit: 60, windowMs: 15 * 60 * 1000 });
            const firestore = requireFirestore();
            const target = await userByPublicId(firestore, input.publicUserId.toUpperCase());
            if (!target || target.id === user.id || await isBlocked(firestore, user.id, target.id)) return null;
            return publicUser(target);
          }),

    sendRequest: elakaProtectedProcedure
          .input(z.object({
            recipientPublicUserId: z.string().trim().regex(/^ELK-\d{6}$/i),
            initialMessage: z.string().trim().max(1000).optional(),
          }))
          .mutation(async ({ ctx, input }) => {
            const user = ctx.elakaUser!;
            await enforceRateLimit(ctx.req, ctx.res, "chat-request-send", { userId: user.id, deviceId: user.deviceId }, { limit: 20, windowMs: 60 * 60 * 1000 });
            const firestore = requireFirestore();
            const target = await userByPublicId(firestore, input.recipientPublicUserId.toUpperCase());
            if (!target) throw new TRPCError({ code: "NOT_FOUND", message: "Elaka user not found." });
            if (target.id === user.id) throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot send a chat request to yourself." });
            if (await isBlocked(firestore, user.id, target.id)) throw new TRPCError({ code: "FORBIDDEN", message: "You cannot contact this user." });
            const guardRef = firestore.collection("chat_request_guards").doc(`${user.id}_${target.id}`);
            const requestId = await firestore.runTransaction(async (transaction) => {
              const [guardSnapshot, targetSnapshot, forwardBlock, reverseBlock] = await Promise.all([
                transaction.get(guardRef),
                transaction.get(firestore.collection("elaka_users").doc(target.authUid)),
                transaction.get(firestore.collection("user_blocks").doc(`${user.id}_${target.id}`)),
                transaction.get(firestore.collection("user_blocks").doc(`${target.id}_${user.id}`)),
              ]);
              if (!targetSnapshot.exists || targetSnapshot.get("id") !== target.id) {
                throw new TRPCError({ code: "NOT_FOUND", message: "Elaka user not found." });
              }
              if (forwardBlock.exists || reverseBlock.exists) {
                throw new TRPCError({ code: "FORBIDDEN", message: "You cannot contact this user." });
              }
              if (guardSnapshot.exists) throw new TRPCError({ code: "CONFLICT", message: "A chat request is already pending." });
              const id = await numericIdTransaction(transaction, firestore, "chat_requests");
              const now = new Date();
              transaction.create(firestore.collection("chat_requests").doc(String(id)), {
                id,
                requesterId: user.id,
                requesterAuthUid: ctx.firebaseAuthUser.uid,
                recipientId: target.id,
                recipientAuthUid: target.authUid,
                listingId: null,
                status: "pending",
                initialMessage: input.initialMessage?.trim() || null,
                createdAt: now,
                updatedAt: now,
              });
              transaction.create(guardRef, { requestId: id });
              return id;
            });
            return {
              requestId,
              status: "pending" as const,
              recipient: publicUser(target),
            };
          }),

    listRequests: elakaProtectedProcedure
          .input(z.object({
            direction: z.enum(["incoming", "outgoing", "all"]).default("all"),
            status: z.enum(["pending", "accepted", "declined"]).optional(),
          }).optional())
          .query(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const user = ctx.elakaUser!;
            const direction = input?.direction ?? "all";
            const [incoming, outgoing] = await Promise.all([
              direction === "outgoing" ? null : firestore.collection("chat_requests").where("recipientId", "==", user.id).get(),
              direction === "incoming" ? null : firestore.collection("chat_requests").where("requesterId", "==", user.id).get(),
            ]);
            const rows = [...(incoming?.docs ?? []), ...(outgoing?.docs ?? [])]
              .map((document) => document.data())
              .filter((request, index, list) => list.findIndex((other) => other.id === request.id) === index)
              .filter((request) => !input?.status || request.status === input.status)
              .sort((a, b) => dateSort(b.createdAt) - dateSort(a.createdAt))
              .slice(0, 100);
            const [users, listings] = await Promise.all([
              docsByNumericIds<UserDoc>(
                firestore,
                "elaka_users",
                rows.flatMap((request) => [request.requesterId, request.recipientId]),
              ),
              docsByNumericIds<ListingDoc>(
                firestore,
                "listings",
                rows.flatMap((request) => Number.isSafeInteger(request.listingId) ? [request.listingId] : []),
              ),
            ]);
            const userMap = new Map(users.map((row) => [row.id, row]));
            const listingMap = new Map(listings.map((row) => [row.id, row]));
            return rows.map((request) => ({
              id: request.id,
              requesterId: request.requesterId,
              recipientId: request.recipientId,
              listingId: request.listingId ?? null,
              listingTitle: listingMap.get(request.listingId)?.title ?? null,
              status: request.status,
              initialMessage: request.initialMessage,
              createdAt: dateValue(request.createdAt),
              updatedAt: dateValue(request.updatedAt),
              requester: publicUser(userMap.get(request.requesterId) ?? null),
              recipient: publicUser(userMap.get(request.recipientId) ?? null),
            }));
          }),

    respondToRequest: elakaProtectedProcedure
          .input(z.object({ requestId: z.number().int().positive(), status: z.enum(["accepted", "declined"]) }))
          .mutation(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const user = ctx.elakaUser!;
            const requestRef = firestore.collection("chat_requests").doc(String(input.requestId));
            const reservedThreadId = await allocateNumericId(firestore, "chat_threads");
            const reservedMessageId = await allocateNumericId(firestore, "chat_messages");
            let outputThreadId: number | null = null;
            await firestore.runTransaction(async (transaction) => {
              const requestSnapshot = await transaction.get(requestRef);
              if (!requestSnapshot.exists) throw new TRPCError({ code: "NOT_FOUND", message: "Chat request not found." });
              const request = requestSnapshot.data()!;
              if (request.recipientId !== user.id || request.recipientAuthUid !== ctx.firebaseAuthUser.uid) {
                throw new TRPCError({ code: "FORBIDDEN", message: "Only the recipient can respond to this request." });
              }
              if (request.status !== "pending") throw new TRPCError({ code: "CONFLICT", message: "This chat request has already been answered." });
              const threadGuard = firestore.collection("chat_request_thread_guards").doc(String(input.requestId));
              const guardRef = firestore.collection("chat_request_guards").doc(`${request.requesterId}_${request.recipientId}`);
              const listingGuardRef = Number.isSafeInteger(request.listingId)
                ? firestore.collection("listing_thread_guards").doc(`${request.listingId}_${request.requesterId}`)
                : null;
              const [threadGuardSnapshot, requesterSnapshot, listingGuardSnapshot] = await Promise.all([
                transaction.get(threadGuard),
                transaction.get(firestore.collection("elaka_users").doc(request.requesterAuthUid)),
                listingGuardRef ? transaction.get(listingGuardRef) : Promise.resolve(null),
              ]);
              if (!requesterSnapshot.exists) throw new TRPCError({ code: "NOT_FOUND", message: "Requesting user no longer exists." });
              const [forwardBlock, reverseBlock] = await Promise.all([
                transaction.get(firestore.collection("user_blocks").doc(`${request.requesterId}_${request.recipientId}`)),
                transaction.get(firestore.collection("user_blocks").doc(`${request.recipientId}_${request.requesterId}`)),
              ]);
              if (forwardBlock.exists || reverseBlock.exists) {
                throw new TRPCError({ code: "FORBIDDEN", message: "This chat is unavailable." });
              }
              if (input.status === "declined") {
                transaction.update(requestRef, { status: "declined", updatedAt: new Date() });
                transaction.delete(guardRef);
                if (listingGuardRef && listingGuardSnapshot?.exists) {
                  transaction.delete(listingGuardRef);
                }
                return;
              }
              if (threadGuardSnapshot.exists) {
                outputThreadId = Number(threadGuardSnapshot.get("threadId"));
                transaction.update(requestRef, { status: "accepted", updatedAt: new Date() });
                transaction.delete(guardRef);
                return;
              }
              const threadId = reservedThreadId;
              outputThreadId = threadId;
              const now = new Date();
              const thread = {
                id: threadId,
                listingId: request.listingId ?? null,
                requestId: input.requestId,
                buyerId: request.requesterId,
                sellerId: request.recipientId,
                buyerAuthUid: request.requesterAuthUid,
                sellerAuthUid: request.recipientAuthUid,
                memberAuthUids: [request.requesterAuthUid, request.recipientAuthUid],
                lastMessageText: request.initialMessage?.slice(0, 240) ?? "",
                lastMessageAt: now,
                createdAt: now,
              };
              transaction.update(requestRef, { status: "accepted", updatedAt: now });
              transaction.delete(guardRef);
              transaction.create(firestore.collection("chat_threads").doc(String(threadId)), thread);
              transaction.create(threadGuard, { threadId });
              if (request.initialMessage) {
                transaction.create(firestore.collection("chat_messages").doc(String(reservedMessageId)), {
                  id: reservedMessageId,
                  threadId,
                  senderId: request.requesterId,
                  senderAuthUid: request.requesterAuthUid,
                  body: request.initialMessage,
                  imageUrl: null,
                  isRead: false,
                  createdAt: now,
                });
              }
            });
            return {
              status: input.status,
              threadId: input.status === "accepted" ? outputThreadId : null,
            };
          }),

    getDirectThread: elakaProtectedProcedure
          .input(z.object({ requestId: z.number().int().positive() }))
          .query(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const user = ctx.elakaUser!;
            const requestSnapshot = await firestore.collection("chat_requests").doc(String(input.requestId)).get();
            if (!requestSnapshot.exists) throw new TRPCError({ code: "NOT_FOUND", message: "Accepted chat request not found." });
            const request = requestSnapshot.data()!;
            if (request.status !== "accepted" || (request.requesterId !== user.id && request.recipientId !== user.id)) {
              throw new TRPCError({ code: "NOT_FOUND", message: "Accepted chat request not found." });
            }
            const peerId = request.requesterId === user.id ? request.recipientId : request.requesterId;
            if (await isBlocked(firestore, user.id, peerId)) throw new TRPCError({ code: "FORBIDDEN", message: "This chat is unavailable." });
            const threads = await firestore.collection("chat_threads").where("requestId", "==", input.requestId).limit(1).get();
            return { threadId: threads.empty ? null : Number(threads.docs[0]!.get("id")) };
          }),

    messages: elakaProtectedProcedure
          .input(z.object({ threadId: z.number().int().positive() }))
          .query(async ({ ctx, input }) => {
            const firestore = requireFirestore();
            const user = ctx.elakaUser!;
            const threadRef = firestore.collection("chat_threads").doc(String(input.threadId));
            const threadSnapshot = await threadRef.get();
            if (!threadSnapshot.exists) throw new TRPCError({ code: "NOT_FOUND", message: "Chat thread not found." });
            const thread = threadSnapshot.data()!;
            if (!Array.isArray(thread.memberAuthUids) ||
                !thread.memberAuthUids.includes(ctx.firebaseAuthUser.uid) ||
                (thread.buyerId !== user.id && thread.sellerId !== user.id)) {
              throw new TRPCError({ code: "FORBIDDEN", message: "Not a participant in this chat." });
            }
            const peerId = thread.buyerId === user.id ? thread.sellerId : thread.buyerId;
            if (await isBlocked(firestore, user.id, peerId)) throw new TRPCError({ code: "FORBIDDEN", message: "This chat is unavailable." });
            await acceptedRequestForThread(firestore, thread);
            const messageSnapshot = await firestore.collection("chat_messages").where("threadId", "==", input.threadId).get();
            const orderedMessages = messageSnapshot.docs
              .map((document) => ({ ref: document.ref, data: document.data() as ChatMessageDoc }))
              .sort((a, b) => dateSort(a.data.createdAt) - dateSort(b.data.createdAt) || a.data.id - b.data.id);
            const unread = orderedMessages.filter(({ data }) => data.senderId !== user.id && !data.isRead);
            if (unread.length) {
              for (let index = 0; index < unread.length; index += 400) {
                const batch = firestore.batch();
                for (const message of unread.slice(index, index + 400)) batch.update(message.ref, { isRead: true });
                await batch.commit();
              }
            }
            const [listing, peer] = await Promise.all([
              typeof thread.listingId === "number" ? getByNumericId<ListingDoc>(firestore, "listings", thread.listingId) : Promise.resolve(null),
              userById(firestore, peerId),
            ]);
            const signedListing = listing ? await getSignedImage(listing) : null;
            const messages = orderedMessages.slice(0, MAX_CHAT_PAGE_SIZE);
            return {
              thread: {
                id: thread.id,
                listingId: thread.listingId,
                requestId: thread.requestId,
                listingTitle: listing?.title ?? (thread.requestId ? "Direct chat" : "Marketplace Item"),
                listingPriceBdt: listing?.priceBdt ?? 0,
                listingIsFree: listing?.isFree ?? false,
                listingStatus: listing?.status ?? "available",
                listingImageUrl: signedListing?.imageUrl ?? null,
                meetupLandmark: listing?.meetupLandmark ?? "",
                peerName: peer?.displayName ?? "Neighbor",
                peerAvatarColor: peer?.avatarColor ?? "#2C99D6",
                peerTrustTenths: peer?.trustScoreTenths ?? 365,
              },
              messages: await Promise.all(messages.map(async ({ data }) => ({
                ...data,
                createdAt: dateValue(data.createdAt),
                imageUrl: data.imageUrl?.startsWith(`media/chat/${input.threadId}/`)
                  ? `/api/chat-media/${input.threadId}/${data.id}`
                  : null,
                isMine: data.senderId === user.id,
              }))),
            };
          }),

    send: elakaProtectedProcedure
          .input(z.object({
            threadId: z.number().int().positive(),
            body: z.string().trim().max(1000).optional(),
            imageUrl: z.string().max(512).nullable().optional(),
          }))
          .mutation(async ({ ctx, input }) => {
            const user = ctx.elakaUser!;
            await enforceRateLimit(ctx.req, ctx.res, "chat-send", { userId: user.id, deviceId: user.deviceId }, { limit: 60, windowMs: 15 * 60 * 1000 });
            const firestore = requireFirestore();
            const threadRef = firestore.collection("chat_threads").doc(String(input.threadId));
            const threadSnapshot = await threadRef.get();
            if (!threadSnapshot.exists) throw new TRPCError({ code: "NOT_FOUND", message: "Chat thread not found." });
            const thread = threadSnapshot.data()!;
            if (!Array.isArray(thread.memberAuthUids) ||
                !thread.memberAuthUids.includes(ctx.firebaseAuthUser.uid) ||
                (thread.buyerId !== user.id && thread.sellerId !== user.id)) {
              throw new TRPCError({ code: "FORBIDDEN", message: "Not a participant in this chat." });
            }
            const peerId = thread.buyerId === user.id ? thread.sellerId : thread.buyerId;
            if (await isBlocked(firestore, user.id, peerId)) throw new TRPCError({ code: "FORBIDDEN", message: "This chat is unavailable." });
            await acceptedRequestForThread(firestore, thread);
            const imagePath = requireStagedImagePath(input.imageUrl, ctx.firebaseAuthUser.uid);
            const body = input.body?.trim() || (imagePath ? "[Image]" : "");
            if (!body && !imagePath) throw new TRPCError({ code: "BAD_REQUEST", message: "Message text or an image is required." });
            const id = await allocateNumericId(firestore, "chat_messages");
            const finalPath = imagePath
              ? `media/chat/${input.threadId}/${ctx.firebaseAuthUser.uid}/${id}.jpg`
              : null;
            if (imagePath && finalPath) await promoteStagedFirebaseImage(ctx.firebaseAuthUser.uid, imagePath, finalPath);
            const now = new Date();
            try {
              await firestore.runTransaction(async (transaction) => {
                const latestThread = await transaction.get(threadRef);
                if (!latestThread.exists ||
                    !Array.isArray(latestThread.get("memberAuthUids")) ||
                    !latestThread.get("memberAuthUids").includes(ctx.firebaseAuthUser.uid) ||
                    (latestThread.get("buyerId") !== user.id && latestThread.get("sellerId") !== user.id)) {
                  throw new TRPCError({ code: "FORBIDDEN", message: "Not a participant in this chat." });
                }
                const [forwardBlock, reverseBlock] = await Promise.all([
                  transaction.get(firestore.collection("user_blocks").doc(`${user.id}_${peerId}`)),
                  transaction.get(firestore.collection("user_blocks").doc(`${peerId}_${user.id}`)),
                ]);
                if (forwardBlock.exists || reverseBlock.exists) {
                  throw new TRPCError({ code: "FORBIDDEN", message: "This chat is unavailable." });
                }
                transaction.create(firestore.collection("chat_messages").doc(String(id)), {
                  id,
                  threadId: input.threadId,
                  senderId: user.id,
                  senderAuthUid: ctx.firebaseAuthUser.uid,
                  body,
                  imageUrl: finalPath,
                  isRead: false,
                  createdAt: now,
                });
                transaction.update(threadRef, {
                  lastMessageText: imagePath && !input.body ? "Photo" : body.slice(0, 240),
                  lastMessageAt: now,
                });
              });
            } catch (error) {
              if (finalPath) await deleteFirebaseStoragePath(finalPath);
              throw error;
            }
            return { id };
          }),
  }),
});
