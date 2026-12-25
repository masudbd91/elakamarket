import React, { useState } from "react";
import {
  Alert,
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { AvatarCircle, ConfirmModal, StatusBadge, TrustMeter } from "@/components/elaka-ui";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { resolveAssetUrl } from "@/lib/elaka-device";
import { trpc } from "@/lib/trpc";
import {
  ELAKA_COLORS,
  formatBdt,
  formatDistance,
  formatRelativeTime,
  LISTING_CONDITIONS,
} from "@/shared/elaka";

export default function ListingDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const numericId = Number(id);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const utils = trpc.useUtils();
  const detailQuery = trpc.elaka.listings.byId.useQuery(
    { id: numericId },
    { enabled: Number.isFinite(numericId) && numericId > 0 },
  );

  const favMutation = trpc.elaka.listings.toggleFavorite.useMutation({
    onSuccess: () => {
      void detailQuery.refetch();
      void utils.elaka.listings.feed.invalidate();
    },
  });

  const statusMutation = trpc.elaka.listings.updateStatus.useMutation({
    onSuccess: () => {
      void detailQuery.refetch();
      void utils.elaka.listings.feed.invalidate();
    },
  });

  const deleteMutation = trpc.elaka.listings.delete.useMutation({
    onSuccess: () => {
      void utils.elaka.listings.feed.invalidate();
      setDeleteOpen(false);
      router.back();
    },
  });

  const startChatMutation = trpc.elaka.chats.startOrGet.useMutation();

  const item = detailQuery.data;

  const handleStartChat = async () => {
    if (!item) return;
    if (item.existingThreadId) {
      router.push({ pathname: "/chat/[id]", params: { id: String(item.existingThreadId) } });
      return;
    }
    if (item.existingRequestId) {
      Alert.alert("Chat request pending", "The seller must accept your request before chat opens.");
      return;
    }
    try {
      const result = await startChatMutation.mutateAsync({ listingId: item.id });
      if (result.threadId) {
        router.push({ pathname: "/chat/[id]", params: { id: String(result.threadId) } });
        return;
      }
      await detailQuery.refetch();
      Alert.alert("Request sent", "The seller must accept your request before chat opens.");
    } catch (error) {
      Alert.alert(
        "Could not request chat",
        error instanceof Error ? error.message : "Please try again.",
      );
    }
  };

  if (detailQuery.isLoading || !item) {
    return (
      <ScreenContainer edges={["top", "bottom", "left", "right"]}>
        <View style={styles.topBar}>
          <Pressable onPress={() => router.back()} style={styles.backBtn}>
            <IconSymbol name="chevron.left" size={24} color={ELAKA_COLORS.ink} />
          </Pressable>
        </View>
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={ELAKA_COLORS.skyBlue} />
        </View>
      </ScreenContainer>
    );
  }

  const imgUri = resolveAssetUrl(item.imageUrl);
  const conditionMeta = LISTING_CONDITIONS.find((c) => c.id === item.condition);

  return (
    <ScreenContainer edges={["top", "bottom", "left", "right"]}>
      <View style={styles.topBar}>
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.7 }]}
        >
          <IconSymbol name="chevron.left" size={24} color={ELAKA_COLORS.ink} />
          <Text style={styles.backText}>Back</Text>
        </Pressable>
        {item.isOwner ? (
          <Pressable
            onPress={() => setDeleteOpen(true)}
            style={({ pressed }) => [styles.deleteBtn, pressed && { opacity: 0.7 }]}
          >
            <IconSymbol name="trash" size={20} color={ELAKA_COLORS.scarletRed} />
          </Pressable>
        ) : null}
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Product Image */}
        {imgUri ? (
          <Image source={{ uri: imgUri }} style={styles.heroImage} contentFit="cover" />
        ) : (
          <View style={[styles.heroImage, styles.heroFallback]}>
            <IconSymbol name="photo" size={44} color={ELAKA_COLORS.skyBlue} />
            <Text style={styles.fallbackText}>No photo provided</Text>
          </View>
        )}

        {/* Seller Card + Trust Meter */}
        <View style={styles.sellerCard}>
          <AvatarCircle
            name={item.seller?.displayName ?? "Neighbor"}
            color={item.seller?.avatarColor}
            size={44}
          />
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Text style={styles.sellerName}>{item.seller?.displayName ?? "Verified Neighbor"}</Text>
              <IconSymbol name="checkmark.seal.fill" size={15} color={ELAKA_COLORS.skyBlue} />
            </View>
            <Text style={styles.sellerLocation}>
              {item.neighborhoodNameEn} ({item.neighborhoodNameBn}) · {formatDistance(item.distanceKm)}
            </Text>
          </View>
          <TrustMeter tenths={item.seller?.trustScoreTenths ?? 365} compact />
        </View>

        {/* Item Content */}
        <View style={styles.contentCard}>
          <View style={styles.badgesRow}>
            <StatusBadge status={item.status} isFree={item.isFree} />
            {conditionMeta ? (
              <View style={styles.infoTag}>
                <Text style={styles.infoTagText}>
                  {conditionMeta.label} · {conditionMeta.bn}
                </Text>
              </View>
            ) : null}
          </View>

          <Text style={styles.title}>{item.title}</Text>
          <Text style={styles.metaLine}>
            Posted {formatRelativeTime(item.createdAt)} · {item.viewsCount} views ·{" "}
            {item.favoritesCount} saved
          </Text>

          <Text style={styles.description}>{item.description}</Text>

          {/* Meetup Landmark */}
          <View style={styles.meetupBox}>
            <IconSymbol name="mappin.and.ellipse" size={20} color={ELAKA_COLORS.scarletRed} />
            <View style={{ flex: 1 }}>
              <Text style={styles.meetupLabel}>Preferred Meetup Spot · দেখা করার জায়গা</Text>
              <Text style={styles.meetupValue}>{item.meetupLandmark}</Text>
            </View>
          </View>

          {/* Bangladesh Safety Tip */}
          <View style={styles.safetyTip}>
            <IconSymbol name="shield.fill" size={17} color={ELAKA_COLORS.skyBlue} />
            <Text style={styles.safetyTipText}>
              Inspect the item in a bright public spot before paying Cash, bKash, or Nagad. Never
              send advance payment to strangers.
            </Text>
          </View>

          {/* Owner Status Switcher */}
          {item.isOwner ? (
            <View style={styles.ownerPanel}>
              <Text style={styles.ownerPanelTitle}>Update Listing Status</Text>
              <View style={styles.statusBtnRow}>
                {(["available", "reserved", "sold"] as const).map((st) => {
                  const active = item.status === st;
                  return (
                    <Pressable
                      key={st}
                      onPress={() => statusMutation.mutate({ id: item.id, status: st })}
                      style={({ pressed }) => [
                        styles.statusBtn,
                        active && styles.statusBtnActive,
                        pressed && { opacity: 0.8 },
                      ]}
                    >
                      <Text style={[styles.statusBtnText, active && { color: "#FFFFFF" }]}>
                        {st === "available"
                          ? "Available"
                          : st === "reserved"
                            ? "Reserved"
                            : "Sold"}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
        </View>
      </ScrollView>

      {/* Bottom Sticky Action Bar */}
      <View style={styles.bottomBar}>
        <Pressable
          onPress={() => favMutation.mutate({ listingId: item.id })}
          style={({ pressed }) => [styles.favBtn, pressed && { opacity: 0.75 }]}
        >
          <IconSymbol
            name={item.isFavorited ? "heart.fill" : "heart"}
            size={24}
            color={item.isFavorited ? ELAKA_COLORS.scarletRed : ELAKA_COLORS.muted}
          />
        </Pressable>

        <View style={{ flex: 1 }}>
          <Text
            style={[styles.bottomPrice, item.isFree && { color: ELAKA_COLORS.scarletRed }]}
          >
            {formatBdt(item.priceBdt, item.isFree)}
          </Text>
          <Text style={styles.bottomPriceSub}>
            {item.isFree
              ? "Neighborhood giveaway"
              : item.isNegotiable
                ? "Negotiable · আলোচনা সাপেক্ষে"
                : "Fixed price · একদাম"}
          </Text>
        </View>

        {item.isOwner ? (
          <Pressable
            onPress={() => router.push("/(tabs)/chats")}
            style={({ pressed }) => [styles.chatCta, pressed && { opacity: 0.85 }]}
          >
            <Text style={styles.chatCtaText}>View Chats</Text>
          </Pressable>
        ) : (
          <Pressable
            onPress={handleStartChat}
            disabled={startChatMutation.isPending || item.status === "sold"}
            style={({ pressed }) => [
              styles.chatCta,
              item.status === "sold" && { opacity: 0.45 },
              pressed && { opacity: 0.85 },
            ]}
          >
            <Text style={styles.chatCtaText}>
              {startChatMutation.isPending
                ? "Sending..."
                : item.status === "sold"
                  ? "Sold Out"
                  : item.existingThreadId
                    ? "Open Chat"
                    : item.existingRequestId
                      ? "Request Pending"
                      : "Request Chat"}
            </Text>
          </Pressable>
        )}
      </View>

      <ConfirmModal
        visible={deleteOpen}
        title="Delete Listing?"
        message="This item will be permanently removed from your neighborhood feed."
        confirmLabel="Delete"
        destructive
        loading={deleteMutation.isPending}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={() => deleteMutation.mutate({ id: item.id })}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderBottomWidth: 1,
    borderBottomColor: ELAKA_COLORS.border,
  },
  backBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    paddingVertical: 4,
  },
  backText: {
    fontSize: 15,
    fontWeight: "700",
    color: ELAKA_COLORS.ink,
  },
  deleteBtn: {
    padding: 8,
    borderRadius: 10,
    backgroundColor: ELAKA_COLORS.scarletRedSoft,
  },
  centerBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  scrollContent: {
    paddingBottom: 24,
  },
  heroImage: {
    width: "100%",
    height: 290,
    backgroundColor: ELAKA_COLORS.cloudWhite,
  },
  heroFallback: {
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
  },
  fallbackText: {
    fontSize: 13,
    color: ELAKA_COLORS.skyBlueDark,
    fontWeight: "600",
  },
  sellerCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 16,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderBottomWidth: 1,
    borderBottomColor: ELAKA_COLORS.border,
  },
  sellerName: {
    fontSize: 15.5,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  sellerLocation: {
    fontSize: 12.5,
    color: ELAKA_COLORS.muted,
    marginTop: 2,
  },
  contentCard: {
    padding: 18,
    gap: 12,
  },
  badgesRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  infoTag: {
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 6,
  },
  infoTagText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: ELAKA_COLORS.skyBlueDark,
  },
  title: {
    fontSize: 21,
    fontWeight: "900",
    color: ELAKA_COLORS.ink,
    lineHeight: 28,
  },
  metaLine: {
    fontSize: 12.5,
    color: ELAKA_COLORS.muted,
  },
  description: {
    fontSize: 15,
    lineHeight: 23,
    color: ELAKA_COLORS.inkSecondary,
  },
  meetupBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    borderRadius: 14,
    padding: 13,
    marginTop: 4,
  },
  meetupLabel: {
    fontSize: 11.5,
    fontWeight: "700",
    color: ELAKA_COLORS.muted,
  },
  meetupValue: {
    fontSize: 14,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
    marginTop: 2,
  },
  safetyTip: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 9,
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    borderRadius: 12,
    padding: 12,
  },
  safetyTipText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: ELAKA_COLORS.inkSecondary,
  },
  ownerPanel: {
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    padding: 14,
    gap: 10,
    marginTop: 4,
  },
  ownerPanelTitle: {
    fontSize: 14,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  statusBtnRow: {
    flexDirection: "row",
    gap: 8,
  },
  statusBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    backgroundColor: ELAKA_COLORS.cloudWhite,
    alignItems: "center",
  },
  statusBtnActive: {
    backgroundColor: ELAKA_COLORS.skyBlue,
    borderColor: ELAKA_COLORS.skyBlue,
  },
  statusBtnText: {
    fontSize: 13,
    fontWeight: "700",
    color: ELAKA_COLORS.inkSecondary,
  },
  bottomBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderTopWidth: 1,
    borderTopColor: ELAKA_COLORS.border,
  },
  favBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    alignItems: "center",
    justifyContent: "center",
  },
  bottomPrice: {
    fontSize: 19,
    fontWeight: "900",
    color: ELAKA_COLORS.ink,
  },
  bottomPriceSub: {
    fontSize: 11.5,
    color: ELAKA_COLORS.muted,
    fontWeight: "600",
  },
  chatCta: {
    backgroundColor: ELAKA_COLORS.scarletRed,
    paddingHorizontal: 20,
    paddingVertical: 13,
    borderRadius: 12,
  },
  chatCtaText: {
    color: "#FFFFFF",
    fontSize: 14.5,
    fontWeight: "800",
  },
});
