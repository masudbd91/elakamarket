import { afterAll, describe, expect, it } from "vitest";
import {
  formatBdt,
  formatDistance,
  formatTrustScore,
  haversineDistanceKm,
  isEligibleSecondaryNeighborhood,
  normalizeBangladeshPhone,
} from "../shared/elaka";
import { elakaRouter as legacyElakaRouter } from "../server/elaka-router";
import { router } from "../server/_core/trpc";
import { closeDb, getDb } from "../server/db";
import { hashElakaSessionToken } from "../server/_core/context";
import type { TrpcContext } from "../server/_core/context";
import { elakaSessions } from "../drizzle/schema";
import { eq } from "drizzle-orm";
import { getOwnedElakaMediaKey } from "../server/storage";

const legacyTestRouter = router({ elaka: legacyElakaRouter });

function createTestCaller(overrides?: Partial<TrpcContext>) {
  return legacyTestRouter.createCaller({
    req: { headers: {} } as any,
    res: { clearCookie: () => {} } as any,
    user: null,
    elakaUser: null,
    elakaSessionToken: null,
    firebaseAuthUser: null,
    ...overrides,
  });
}

describe("Elaka Bangladesh domain rules", () => {
  it("normalizes valid Bangladeshi mobile numbers and rejects invalid ones", () => {
    const a = normalizeBangladeshPhone("01712-345678");
    expect(a.ok).toBe(true);
    if (a.ok) {
      expect(a.e164).toBe("+8801712345678");
      expect(a.masked).toBe("+880 17XX-XXX678");
    }

    const b = normalizeBangladeshPhone("+880 1819 001122");
    expect(b.ok).toBe(true);
    if (b.ok) expect(b.e164).toBe("+8801819001122");

    const invalidPrefix = normalizeBangladeshPhone("01212345678");
    expect(invalidPrefix.ok).toBe(false);

    const tooShort = normalizeBangladeshPhone("0171234");
    expect(tooShort.ok).toBe(false);
  });

  it("enforces the 8 km proximity limit for connecting a second neighborhood", () => {
    const dhanmondi = { id: 1, lat: 23.7465, lng: 90.376 };
    const kalabagan = { id: 2, lat: 23.7486, lng: 90.3822 };
    const uttara = { id: 3, lat: 23.8693, lng: 90.4001 };

    const near = isEligibleSecondaryNeighborhood(dhanmondi, kalabagan);
    expect(near.eligible).toBe(true);
    expect(near.distanceKm).toBeLessThan(2);

    const far = isEligibleSecondaryNeighborhood(dhanmondi, uttara);
    expect(far.eligible).toBe(false);
    expect(far.distanceKm).toBeGreaterThan(10);

    expect(formatDistance(0.42)).toBe("400m");
    expect(formatDistance(2.34)).toBe("2.3 km");
    expect(haversineDistanceKm(23.7465, 90.376, 23.7465, 90.376)).toBe(0);
  });

  it("formats BDT prices and Trust Meter scores cleanly", () => {
    expect(formatBdt(14500)).toBe("৳14,500");
    expect(formatBdt(0, true)).toBe("ফ্রি · Free");
    expect(formatTrustScore(365)).toBe("36.5°");
  });

  it("accepts only Elaka-issued media keys owned by the current user", () => {
    expect(
      getOwnedElakaMediaKey(
        "/media/public/elaka/user_42_1712345678_a1b2c3.jpg",
        42,
      ),
    ).toBe("public/elaka/user_42_1712345678_a1b2c3.jpg");
    expect(
      getOwnedElakaMediaKey(
        "/media/public/elaka/user_43_1712345678_a1b2c3.jpg",
        42,
      ),
    ).toBeNull();
    expect(
      getOwnedElakaMediaKey("https://attacker.example/image.jpg", 42),
    ).toBeNull();
    expect(
      getOwnedElakaMediaKey(
        "/media/public/async-images/seed.webp",
        42,
      ),
    ).toBeNull();
  });
});

describe.skipIf(!process.env.ELAKA_RUN_DB_TESTS)(
  "Elaka end-to-end backend flows (isolated DB)",
  () => {
    afterAll(async () => {
      await closeDb();
    });

    it("enforces 1 phone per device, 2 nearby neighborhoods, listings, community, chat, and account deletion", async () => {
      const publicCaller = createTestCaller();
      const allNbs = await publicCaller.elaka.neighborhoods.list();
      expect(allNbs.length).toBeGreaterThanOrEqual(20);

      const dhanmondi = allNbs.find((n) => n.slug === "dhanmondi")!;
      const kalabagan = allNbs.find((n) => n.slug === "kalabagan")!;
      const agrabad = allNbs.find((n) => n.slug === "agrabad")!;

      const deviceA = "test_device_alpha_0001";
      const deviceB = "test_device_beta_0002";

      // 1. Request OTP for valid BD phone
      const otpRes = await publicCaller.elaka.auth.requestOtp({
        phone: "01799-887766",
        deviceId: deviceA,
      });
      expect(otpRes.ok).toBe(true);
      expect(otpRes.previewCode).toHaveLength(6);

      // 2. Reject connecting a far secondary neighborhood (Dhaka + Chattogram)
      await expect(
        publicCaller.elaka.auth.verifyOtpAndBind({
          phone: "01799887766",
          deviceId: deviceA,
          code: otpRes.previewCode!,
          displayName: "Masud Tester",
          primaryNeighborhoodId: dhanmondi.id,
          secondaryNeighborhoodId: agrabad.id,
        }),
      ).rejects.toThrow(/within 8 km/i);

      // 3. Bind successfully with 2 nearby neighborhoods
      const verified = await publicCaller.elaka.auth.verifyOtpAndBind({
        phone: "01799887766",
        deviceId: deviceA,
        code: otpRes.previewCode!,
        displayName: "Masud Tester",
        primaryNeighborhoodId: dhanmondi.id,
        secondaryNeighborhoodId: kalabagan.id,
      });
      expect(verified.token.length).toBeGreaterThan(20);
      expect(verified.user.primaryNeighborhoodId).toBe(dhanmondi.id);
      expect(verified.user.secondaryNeighborhoodId).toBe(kalabagan.id);
      const db = await getDb();
      const storedSession = await db!
        .select()
        .from(elakaSessions)
        .where(eq(elakaSessions.tokenHash, hashElakaSessionToken(verified.token)))
        .limit(1);
      expect(storedSession[0]?.token).toBeNull();
      expect(storedSession[0]?.tokenHash).toBe(hashElakaSessionToken(verified.token));

      // 4. Reject a SECOND phone number on the SAME device
      await expect(
        publicCaller.elaka.auth.requestOtp({
          phone: "01899-112233",
          deviceId: deviceA,
        }),
      ).rejects.toThrow(/one phone number per device/i);

      // 5. Reject the SAME phone number on a DIFFERENT device
      await expect(
        publicCaller.elaka.auth.requestOtp({
          phone: "01799-887766",
          deviceId: deviceB,
        }),
      ).rejects.toThrow(/already verified on another device/i);

      // 5b. Allow returning user to Log In after uninstall/reinstall via OTP transfer (revokes old device)
      const transferOtp = await publicCaller.elaka.auth.requestOtp({
        phone: "01799-887766",
        deviceId: deviceB,
        allowDeviceTransfer: true,
      });
      expect(transferOtp.ok).toBe(true);
      expect(transferOtp.isDeviceTransfer).toBe(true);
      expect(transferOtp.isExistingAccount).toBe(true);

      const transferred = await publicCaller.elaka.auth.verifyOtpAndBind({
        phone: "01799-887766",
        deviceId: deviceB,
        code: transferOtp.previewCode!,
        allowDeviceTransfer: true,
      });
      expect(transferred.user.id).toBe(verified.user.id);
      expect(transferred.user.deviceId).toBe(deviceB);
      expect(transferred.user.displayName).toBe("Masud Tester");

      // Old deviceA is no longer bound once transferred to deviceB
      const oldDeviceStatus = await publicCaller.elaka.auth.deviceStatus({
        deviceId: deviceA,
      });
      expect(oldDeviceStatus.deviceBound).toBe(false);

      // Re-bind back to deviceA via transfer so remaining assertions match deviceA
      const backOtp = await publicCaller.elaka.auth.requestOtp({
        phone: "01799-887766",
        deviceId: deviceA,
        allowDeviceTransfer: true,
      });
      const rebound = await publicCaller.elaka.auth.verifyOtpAndBind({
        phone: "01799-887766",
        deviceId: deviceA,
        code: backOtp.previewCode!,
        allowDeviceTransfer: true,
      });

      // Create authenticated caller using the verified user record
      const authedCaller = createTestCaller({
        elakaUser: {
          id: verified.user.id,
          publicUserId: verified.user.publicUserId,
          phone: verified.user.phone,
          deviceId: verified.user.deviceId,
          displayName: verified.user.displayName,
          avatarColor: verified.user.avatarColor,
          trustScoreTenths: verified.user.trustScoreTenths,
          primaryNeighborhoodId: verified.user.primaryNeighborhoodId,
          secondaryNeighborhoodId: verified.user.secondaryNeighborhoodId,
          activeScope: verified.user.activeScope,
          firstBadgeUnlocked: verified.user.firstBadgeUnlocked,
          isSeedAccount: false,
          verifiedAt: new Date(verified.user.verifiedAt),
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        elakaSessionToken: rebound.token,
      });

      await authedCaller.elaka.auth.logout();
      const revokedSession = await db!
        .select({ id: elakaSessions.id })
        .from(elakaSessions)
        .where(eq(elakaSessions.tokenHash, hashElakaSessionToken(rebound.token)))
        .limit(1);
      expect(revokedSession).toHaveLength(0);

      // 6. Marketplace listing creation, favorite toggle & status update
      const createdListing = await authedCaller.elaka.listings.create({
        title: "Casio Scientific Calculator fx-991CW",
        description: "Used for one semester at DU, clean screen and box included.",
        category: "books",
        priceBdt: 1850,
        isFree: false,
        isNegotiable: true,
        condition: "like_new",
        neighborhoodId: dhanmondi.id,
        meetupLandmark: "Dhanmondi 8/A Bridge",
      });
      expect(createdListing.id).toBeGreaterThan(0);

      const createdSecondaryListing = await authedCaller.elaka.listings.create({
        title: "Connected neighborhood textbook",
        description: "A clean textbook available for a nearby connected neighbor.",
        category: "books",
        priceBdt: 500,
        isFree: false,
        isNegotiable: true,
        condition: "good",
        neighborhoodId: kalabagan.id,
        meetupLandmark: "Kalabagan Bus Stand",
      });
      expect(createdSecondaryListing.id).toBeGreaterThan(0);

      await expect(
        authedCaller.elaka.listings.create({
          title: "Unauthorized neighborhood item",
          description: "This item must not be posted outside connected areas.",
          category: "books",
          priceBdt: 500,
          isFree: false,
          isNegotiable: true,
          condition: "good",
          neighborhoodId: agrabad.id,
          meetupLandmark: "Agrabad Access Road",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      const fav = await authedCaller.elaka.listings.toggleFavorite({
        listingId: createdListing.id,
      });
      expect(fav.isFavorited).toBe(true);

      const statusUpdate = await authedCaller.elaka.listings.updateStatus({
        id: createdListing.id,
        status: "sold",
      });
      expect(statusUpdate.status).toBe("sold");

      // 7. Contextual chat with a seeded neighbor listing
      const feed = await authedCaller.elaka.listings.feed();
      const cappedFeed = await authedCaller.elaka.listings.feed({ limit: 1 });
      expect(cappedFeed.length).toBeLessThanOrEqual(1);
      expect(cappedFeed.every((item) =>
        [dhanmondi.id, kalabagan.id].includes(item.neighborhoodId),
      )).toBe(true);
      const neighborItem = feed.find((l) => l.sellerId !== verified.user.id)!;
      expect(neighborItem).toBeDefined();

      const thread = await authedCaller.elaka.chats.startOrGet({
        listingId: neighborItem.id,
      });
      await authedCaller.elaka.chats.send({
        threadId: thread.threadId,
        body: "আসসালামু আলাইকুম, এটি কি এখনো আছে?",
      });
      await authedCaller.elaka.chats.send({
        threadId: thread.threadId,
        imageUrl: "/media/public/elaka/test-chat-photo.jpg",
      });
      const threadDetail = await authedCaller.elaka.chats.messages({
        threadId: thread.threadId,
      });
      expect(threadDetail.messages).toHaveLength(2);
      expect(threadDetail.messages[1]!.imageUrl).toContain("test-chat-photo.jpg");
      const cappedChats = await authedCaller.elaka.chats.list({ limit: 1 });
      expect(cappedChats.length).toBeLessThanOrEqual(1);

      // 8. Community comment unlocks first badge
      const communityFeed = await authedCaller.elaka.community.feed();
      const cappedCommunityFeed = await authedCaller.elaka.community.feed({ limit: 1 });
      expect(cappedCommunityFeed.length).toBeLessThanOrEqual(1);
      expect(cappedCommunityFeed.every((post) =>
        [dhanmondi.id, kalabagan.id].includes(post.neighborhoodId),
      )).toBe(true);
      const firstPost = communityFeed[0]!;
      const commentRes = await authedCaller.elaka.community.addComment({
        postId: firstPost.id,
        body: "Thanks for sharing with the neighborhood!",
      });
      expect(commentRes.unlockedFirstBadge).toBe(true);

      const createdCommunityPost = await authedCaller.elaka.community.create({
        topic: "recommendations",
        title: "Connected neighborhood recommendation",
        body: "Sharing a recommendation with my connected secondary neighborhood.",
        neighborhoodId: kalabagan.id,
      });
      expect(createdCommunityPost.id).toBeGreaterThan(0);

      await expect(
        authedCaller.elaka.community.create({
          topic: "news",
          title: "Unauthorized neighborhood post",
          body: "This post must not be created in an unconnected neighborhood.",
          neighborhoodId: agrabad.id,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // 8b. Live GPS nearest neighborhood & Google Maps nearby discovery
      const nearest = await publicCaller.elaka.neighborhoods.nearest({
        lat: 23.7465,
        lng: 90.376,
        skipExternalGeocode: true,
      });
      expect(nearest.nearest?.slug).toBe("dhanmondi");
      expect(nearest.isInBangladesh).toBe(true);
      expect(nearest.within8km.length).toBeGreaterThan(0);

      const discovered = await authedCaller.elaka.places.discoverNearby({
        lat: 23.7465,
        lng: 90.376,
        useLiveCoords: true,
        skipExternalFetch: true,
        limit: 1,
      });
      expect(discovered.mode).toBe("live");
      expect(discovered.originLat).toBeCloseTo(23.7465, 3);
      expect(discovered.places.length).toBeLessThanOrEqual(1);
      expect(discovered.places.every((place) =>
        [dhanmondi.id, kalabagan.id].includes(place.neighborhoodId),
      )).toBe(true);

      const createdSpot = await authedCaller.elaka.places.create({
        name: "GPS Verified Cha Stall",
        category: "tea_snacks",
        address: "Dhanmondi 27 Corner",
        openHours: "7:00 AM – 11:00 PM",
        description: "Fresh ginger tea pinned via live GPS coordinates.",
        neighborhoodId: dhanmondi.id,
        lat: 23.7512,
        lng: 90.3741,
      });
      expect(createdSpot.id).toBeGreaterThan(0);

      const createdSecondarySpot = await authedCaller.elaka.places.create({
        name: "Connected Pharmacy",
        category: "pharmacy",
        address: "Kalabagan Main Road",
        openHours: "8:00 AM – 10:00 PM",
        description: "A pharmacy recommendation in the connected neighborhood.",
        neighborhoodId: kalabagan.id,
      });
      expect(createdSecondarySpot.id).toBeGreaterThan(0);

      await expect(
        authedCaller.elaka.places.create({
          name: "Unauthorized Pharmacy",
          category: "pharmacy",
          address: "Agrabad Commercial Area",
          openHours: "8:00 AM – 10:00 PM",
          description: "This place must not be added outside connected areas.",
          neighborhoodId: agrabad.id,
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });

      // 9. Self-service Account Deletion unbinds the device
      const del = await authedCaller.elaka.auth.deleteAccount();
      expect(del.deleted).toBe(true);

      const statusAfterDelete = await publicCaller.elaka.auth.deviceStatus({
        deviceId: deviceA,
      });
      expect(statusAfterDelete.deviceBound).toBe(false);
    });
  },
);
