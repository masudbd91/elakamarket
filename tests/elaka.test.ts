import { afterAll, describe, expect, it } from "vitest";
import {
  formatBdt,
  formatDistance,
  formatTrustScore,
  haversineDistanceKm,
  isEligibleSecondaryNeighborhood,
  normalizeBangladeshPhone,
} from "../shared/elaka";
import { appRouter } from "../server/routers";
import { closeDb } from "../server/db";
import type { TrpcContext } from "../server/_core/context";

function createTestCaller(overrides?: Partial<TrpcContext>) {
  return appRouter.createCaller({
    req: { headers: {} } as any,
    res: { clearCookie: () => {} } as any,
    user: null,
    elakaUser: null,
    elakaSessionToken: null,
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
      await publicCaller.elaka.auth.verifyOtpAndBind({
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
        elakaSessionToken: verified.token,
      });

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
        imageUrl: "/manus-storage/public/elaka/test-chat-photo.jpg",
      });
      const threadDetail = await authedCaller.elaka.chats.messages({
        threadId: thread.threadId,
      });
      expect(threadDetail.messages).toHaveLength(2);
      expect(threadDetail.messages[1]!.imageUrl).toContain("test-chat-photo.jpg");

      // 8. Community comment unlocks first badge
      const communityFeed = await authedCaller.elaka.community.feed();
      const firstPost = communityFeed[0]!;
      const commentRes = await authedCaller.elaka.community.addComment({
        postId: firstPost.id,
        body: "Thanks for sharing with the neighborhood!",
      });
      expect(commentRes.unlockedFirstBadge).toBe(true);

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
      });
      expect(discovered.mode).toBe("live");
      expect(discovered.originLat).toBeCloseTo(23.7465, 3);
      expect(discovered.places.length).toBeGreaterThan(0);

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
