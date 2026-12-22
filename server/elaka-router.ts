import crypto from "crypto";
import { TRPCError } from "@trpc/server";
import { and, desc, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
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
import { publicProcedure, router } from "./_core/trpc";
import { getDb } from "./db";
import { ensureElakaSeeded } from "./seed";
import {
  fetchLiveNearbyPlaces,
  getBrowserGoogleMapsJsUrl,
  reverseGeocodeAreaLabel,
} from "./nearby-discovery";
import { storagePut } from "./storage";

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

/**
 * Pluggable SMS dispatch helper.
 * When BANGLADESH_SMS_API_URL + BANGLADESH_SMS_API_KEY are configured in production secrets,
 * it dispatches a real SMS; otherwise it operates in Preview OTP mode for testing.
 */
async function sendOtpSmsOrPreview(
  phone: string,
  code: string,
): Promise<{
  deliveryMode: "sms" | "preview";
  previewCode?: string;
}> {
  const smsUrl = process.env.BANGLADESH_SMS_API_URL;
  const smsKey = process.env.BANGLADESH_SMS_API_KEY;
  if (
    smsUrl &&
    smsKey &&
    process.env.NODE_ENV !== "test" &&
    process.env.CI !== "1"
  ) {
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
      if (resp.ok) {
        return { deliveryMode: "sms" };
      }
      const errorBody = await resp.text().catch(() => "");
      console.warn(
        `[Elaka SMS] Infobip rejected request (${resp.status}): ${errorBody.slice(0, 300)}`,
      );
    } catch (err) {
      console.warn(
        "[Elaka SMS] SMS gateway error, falling back to preview mode:",
        err,
      );
    }
  }
  return { deliveryMode: "preview", previewCode: code };
}

export const elakaRouter = router({
  auth: router({
    deviceStatus: publicProcedure
      .input(z.object({ deviceId: z.string().min(8).max(128) }))
      .query(async ({ ctx, input }) => {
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

    requestOtp: publicProcedure
      .input(
        z.object({
          phone: z.string().min(8).max(32),
          deviceId: z.string().min(8).max(128),
          allowDeviceTransfer: z.boolean().optional(),
        }),
      )
      .mutation(async ({ input }) => {
        const db = await requireDb();
        const normalized = normalizeBangladeshPhone(input.phone);
        if (!normalized.ok) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: normalized.error,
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
          code,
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
      .mutation(async ({ input }) => {
        const db = await requireDb();
        const normalized = normalizeBangladeshPhone(input.phone);
        if (!normalized.ok) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: normalized.error,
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
              eq(phoneOtps.code, input.code.trim()),
              isNull(phoneOtps.consumedAt),
              gt(phoneOtps.expiresAt, now),
            ),
          )
          .orderBy(desc(phoneOtps.id))
          .limit(1);

        if (otpRows.length === 0) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "Invalid or expired 6-digit verification code. Please request a new code.",
          });
        }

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

        // Consume OTP
        await db
          .update(phoneOtps)
          .set({ consumedAt: now })
          .where(eq(phoneOtps.id, otpRows[0]!.id));

        // Issue durable device session token (365 days)
        const token = crypto.randomBytes(32).toString("hex");
        const sessionExpires = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
        await db.insert(elakaSessions).values({
          token,
          userId: userRecord.id,
          deviceId: input.deviceId,
          expiresAt: sessionExpires,
        });

        return {
          token,
          user: hydrateUserProfile(userRecord, nbMap),
        };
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

      // Remove user's data cleanly for Play Store Data Deletion compliance
      const threads = await db
        .select({ id: chatThreads.id })
        .from(chatThreads)
        .where(or(eq(chatThreads.buyerId, uid), eq(chatThreads.sellerId, uid)));
      const threadIds = threads.map((t) => t.id);
      if (threadIds.length > 0) {
        await db
          .delete(chatMessages)
          .where(inArray(chatMessages.threadId, threadIds));
        await db.delete(chatThreads).where(inArray(chatThreads.id, threadIds));
      }

      await db
        .delete(chatRequests)
        .where(
          or(
            eq(chatRequests.requesterId, uid),
            eq(chatRequests.recipientId, uid),
          ),
        );
      await db.delete(listingFavorites).where(eq(listingFavorites.userId, uid));
      await db.delete(listings).where(eq(listings.sellerId, uid));
      await db.delete(communityLikes).where(eq(communityLikes.userId, uid));
      await db
        .delete(communityComments)
        .where(eq(communityComments.authorId, uid));
      await db.delete(communityPosts).where(eq(communityPosts.authorId, uid));
      await db.delete(elakaSessions).where(eq(elakaSessions.userId, uid));
      await db.delete(elakaUsers).where(eq(elakaUsers.id, uid));

      return { deleted: true as const };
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
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const cleanBase64 = input.base64Data.replace(
          /^data:image\/\w+;base64,/,
          "",
        );
        const buffer = Buffer.from(cleanBase64, "base64");
        if (buffer.byteLength > 5 * 1024 * 1024) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Image must be 5 MB or smaller.",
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

        let rows = await db
          .select()
          .from(listings)
          .orderBy(desc(listings.createdAt));

        if (input?.mineOnly) {
          rows = rows.filter((r) => r.sellerId === ctx.elakaUser.id);
        } else if (input?.savedOnly) {
          rows = rows.filter((r) => myFavSet.has(r.id));
        } else {
          // Show listings in user's connected neighborhood(s) first; if none exist in that area yet,
          // include nearest Dhaka/Bangladesh items clearly tagged with their real distance so feed is never empty.
          const scoped = rows.filter((r) =>
            targetIds.includes(r.neighborhoodId),
          );
          rows = scoped.length > 0 ? scoped : rows;
        }

        if (input?.category && input.category !== "all") {
          if (input.category === "free") {
            rows = rows.filter((r) => r.isFree || r.category === "free");
          } else {
            rows = rows.filter((r) => r.category === input.category);
          }
        }
        if (input?.freeOnly) {
          rows = rows.filter((r) => r.isFree);
        }
        if (input?.maxPrice) {
          rows = rows.filter((r) => r.priceBdt <= input.maxPrice!);
        }
        if (input?.search?.trim()) {
          const q = input.search.trim().toLowerCase();
          rows = rows.filter(
            (r) =>
              r.title.toLowerCase().includes(q) ||
              r.description.toLowerCase().includes(q) ||
              r.meetupLandmark.toLowerCase().includes(q),
          );
        }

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
        const db = await requireDb();
        const allowedIds = [
          ctx.elakaUser.primaryNeighborhoodId,
          ...(ctx.elakaUser.secondaryNeighborhoodId
            ? [ctx.elakaUser.secondaryNeighborhoodId]
            : []),
        ];
        if (!allowedIds.includes(input.neighborhoodId)) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message:
              "You can only post items inside your verified connected neighborhoods.",
          });
        }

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
        let rows = await db
          .select()
          .from(communityPosts)
          .orderBy(desc(communityPosts.createdAt));

        if (input?.mineOnly) {
          rows = rows.filter((p) => p.authorId === ctx.elakaUser.id);
        } else {
          const scoped = rows.filter((p) =>
            targetIds.includes(p.neighborhoodId),
          );
          rows = scoped.length > 0 ? scoped : rows;
        }

        if (input?.topic && input.topic !== "all") {
          rows = rows.filter((p) => p.topic === input.topic);
        }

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
        const db = await requireDb();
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

        let rows = await db.select().from(localPlaces);
        const scoped = rows.filter((p) => targetIds.includes(p.neighborhoodId));
        rows = scoped.length > 0 ? scoped : rows;

        if (input?.category && input.category !== "all") {
          rows = rows.filter((p) => p.category === input.category);
        }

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

        const dbRows = await db.select().from(localPlaces);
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

        // If live mode has neither local OSM results nor close Elaka spots, include all Elaka spots clearly sorted by distance
        let combined = [...elakaSpots, ...liveSpots];
        if (combined.length === 0) {
          combined = dbRows.map((p) => {
            const nb = nbMap.get(p.neighborhoodId);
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
              distanceKm: haversineDistanceKm(
                originLat,
                originLng,
                p.lat,
                p.lng,
              ),
              ratingTenths: p.ratingTenths,
              reviewsCount: p.reviewsCount,
              neighborhoodId: p.neighborhoodId,
              neighborhoodNameEn: nb?.nameEn ?? "Dhaka",
              neighborhoodNameBn: nb?.nameBn ?? "ঢাকা",
              source: "elaka_spot" as const,
            };
          });
        }

        if (input.category && input.category !== "all") {
          combined = combined.filter((p) => p.category === input.category);
        }

        combined.sort((a, b) => a.distanceKm - b.distanceKm);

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
    list: elakaProtectedProcedure.query(async ({ ctx }) => {
      const db = await requireDb();
      const uid = ctx.elakaUser.id;
      const threads = await db
        .select()
        .from(chatThreads)
        .where(or(eq(chatThreads.buyerId, uid), eq(chatThreads.sellerId, uid)))
        .orderBy(desc(chatThreads.lastMessageAt));

      if (threads.length === 0) return [];

      const allListings = await db.select().from(listings);
      const listingMap = new Map(allListings.map((l) => [l.id, l]));
      const allUsers = await db.select().from(elakaUsers);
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

      return threads.map((t) => {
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
      .query(async ({ input }) => {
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
        return rows[0] ?? null;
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
          .orderBy(desc(chatRequests.createdAt));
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
          .orderBy(chatMessages.createdAt);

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

        const messageBody =
          input.body?.trim() || (input.imageUrl ? "[Image]" : "");
        if (!messageBody && !input.imageUrl) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Message text or an image is required.",
          });
        }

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
