import React, { useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { AvatarCircle, NeighborhoodBar } from "@/components/elaka-ui";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useElaka, type ElakaUserProfile } from "@/lib/elaka-context";
import { resolveAssetUrl } from "@/lib/elaka-device";
import { trpc } from "@/lib/trpc";
import { parseScope, useElakaWebQuery } from "@/lib/elaka-query";
import {
  COMMUNITY_TOPICS,
  ELAKA_COLORS,
  formatDistance,
  formatRelativeTime,
} from "@/shared/elaka";

export default function CommunityScreen() {
  const router = useRouter();
  const { user, updateLocalUser } = useElaka();
  const { params, setQueryParams } = useElakaWebQuery();
  const urlScope = parseScope(params.scope);
  const [topic, setTopic] = useState(
    typeof params.topic === "string" ? params.topic : "all",
  );

  const utils = trpc.useUtils();
  const updateNbMutation = trpc.elaka.neighborhoods.update.useMutation();
  const likeMutation = trpc.elaka.community.toggleLike.useMutation({
    onSuccess: () => utils.elaka.community.feed.invalidate(),
  });

  const feedQuery = trpc.elaka.community.feed.useQuery(
    { scope: urlScope ?? user?.activeScope, topic },
    { enabled: Boolean(user) },
  );

  if (!user) return null;

  const handleCycleScope = async () => {
    if (!user.secondaryNeighborhoodId) return;
    const nextScope =
      user.activeScope === "both"
        ? "primary"
        : user.activeScope === "primary"
          ? "secondary"
          : "both";
    const updated = await updateNbMutation.mutateAsync({
      primaryNeighborhoodId: user.primaryNeighborhoodId,
      secondaryNeighborhoodId: user.secondaryNeighborhoodId,
      activeScope: nextScope,
    });
      updateLocalUser(updated as ElakaUserProfile);
      setQueryParams({ scope: nextScope });
  };

  const getTopicMeta = (id: string) =>
    COMMUNITY_TOPICS.find((t) => t.id === id) ?? { label: "Local", bn: "এলাকা" };

  return (
    <ScreenContainer edges={["top", "left", "right"]}>
      <NeighborhoodBar
        user={user}
        scopeOverride={urlScope}
        onOpenNeighborhoods={() => router.push("/neighborhoods")}
        onCycleScope={handleCycleScope}
        rightSlot={
          <View style={styles.headerBadge}>
            <Text style={styles.headerBadgeText}>পাড়া · Story</Text>
          </View>
        }
      />

      <View style={styles.chipsStrip}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsScroll}
        >
          {COMMUNITY_TOPICS.map((t) => {
            const active = topic === t.id;
            return (
              <Pressable
                key={t.id}
                onPress={() => {
                  setTopic(t.id);
                  setQueryParams({ topic: t.id === "all" ? undefined : t.id });
                }}
                style={({ pressed }) => [
                  styles.chip,
                  active && styles.chipActive,
                  pressed && { opacity: 0.8 },
                ]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {t.label} · {t.bn}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {feedQuery.isLoading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={ELAKA_COLORS.skyBlue} />
        </View>
      ) : (
        <FlatList
          data={feedQuery.data ?? []}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={feedQuery.isRefetching}
              onRefresh={() => {
                void feedQuery.refetch();
              }}
              tintColor={ELAKA_COLORS.skyBlue}
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>Quiet in your Elaka right now</Text>
              <Text style={styles.emptySub}>
                Ask a question, share a DESCO/WASA update, or recommend a local spot!
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const tMeta = getTopicMeta(item.topic);
            const imgUri = resolveAssetUrl(item.imageUrl);
            const isSafety = item.topic === "safety" || item.topic === "lost_found";
            return (
              <Pressable
                onPress={() =>
                  router.push({ pathname: "/post/[id]", params: { id: String(item.id) } })
                }
                style={({ pressed }) => [styles.postCard, pressed && { opacity: 0.92 }]}
              >
                <View style={styles.postTopRow}>
                  <View
                    style={[
                      styles.topicPill,
                      isSafety && { backgroundColor: ELAKA_COLORS.scarletRedSoft },
                    ]}
                  >
                    <Text
                      style={[
                        styles.topicPillText,
                        isSafety && { color: ELAKA_COLORS.scarletRed },
                      ]}
                    >
                      {tMeta.label} · {tMeta.bn}
                    </Text>
                  </View>
                  <Text style={styles.postMeta}>
                    {item.neighborhoodNameEn} · {formatDistance(item.distanceKm)}
                  </Text>
                </View>

                <Text style={styles.postTitle}>{item.title}</Text>
                <Text style={styles.postBody} numberOfLines={3}>
                  {item.body}
                </Text>

                {imgUri ? (
                  <Image source={{ uri: imgUri }} style={styles.postImage} contentFit="cover" />
                ) : null}

                <View style={styles.postFooter}>
                  <View style={styles.authorRow}>
                    <AvatarCircle
                      name={item.authorName}
                      color={item.authorAvatarColor}
                      size={24}
                    />
                    <Text style={styles.authorName}>
                      {item.authorName} · {formatRelativeTime(item.createdAt)}
                    </Text>
                  </View>

                  <View style={styles.actionsRow}>
                    <Pressable
                      onPress={(e) => {
                        e.stopPropagation();
                        likeMutation.mutate({ postId: item.id });
                      }}
                      style={({ pressed }) => [styles.actionBtn, pressed && { opacity: 0.7 }]}
                    >
                      <IconSymbol
                        name={item.isLiked ? "hand.thumbsup.fill" : "hand.thumbsup"}
                        size={16}
                        color={item.isLiked ? ELAKA_COLORS.skyBlue : ELAKA_COLORS.muted}
                      />
                      <Text
                        style={[
                          styles.actionText,
                          item.isLiked && { color: ELAKA_COLORS.skyBlue, fontWeight: "700" },
                        ]}
                      >
                        {item.likesCount}
                      </Text>
                    </Pressable>

                    <View style={styles.actionBtn}>
                      <IconSymbol name="message.fill" size={15} color={ELAKA_COLORS.muted} />
                      <Text style={styles.actionText}>{item.commentsCount}</Text>
                    </View>
                  </View>
                </View>
              </Pressable>
            );
          }}
        />
      )}

      <Pressable
        onPress={() => router.push("/create-post")}
        style={({ pressed }) => [styles.fab, pressed && { opacity: 0.88 }]}
      >
        <IconSymbol name="plus" size={20} color="#FFFFFF" />
        <Text style={styles.fabText}>Write · লিখুন</Text>
      </Pressable>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  headerBadge: {
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 99,
  },
  headerBadgeText: {
    fontSize: 12,
    fontWeight: "800",
    color: ELAKA_COLORS.skyBlueDark,
  },
  chipsStrip: {
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderBottomWidth: 1,
    borderBottomColor: ELAKA_COLORS.border,
  },
  chipsScroll: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    backgroundColor: ELAKA_COLORS.cloudWhite,
  },
  chipActive: {
    backgroundColor: ELAKA_COLORS.skyBlue,
    borderColor: ELAKA_COLORS.skyBlue,
  },
  chipText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: ELAKA_COLORS.inkSecondary,
  },
  chipTextActive: {
    color: "#FFFFFF",
  },
  listContent: {
    padding: 14,
    gap: 12,
    paddingBottom: 92,
  },
  postCard: {
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 16,
    padding: 15,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    gap: 8,
  },
  postTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  topicPill: {
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 7,
  },
  topicPillText: {
    fontSize: 11,
    fontWeight: "800",
    color: ELAKA_COLORS.skyBlueDark,
  },
  postMeta: {
    fontSize: 11.5,
    color: ELAKA_COLORS.muted,
    fontWeight: "600",
  },
  postTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
    lineHeight: 22,
  },
  postBody: {
    fontSize: 14,
    lineHeight: 20,
    color: ELAKA_COLORS.inkSecondary,
  },
  postImage: {
    width: "100%",
    height: 175,
    borderRadius: 12,
    marginTop: 4,
  },
  postFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 6,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: ELAKA_COLORS.border,
  },
  authorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  authorName: {
    fontSize: 12,
    color: ELAKA_COLORS.muted,
    fontWeight: "600",
  },
  actionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  actionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  actionText: {
    fontSize: 12.5,
    color: ELAKA_COLORS.muted,
    fontWeight: "600",
  },
  centerBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyBox: {
    alignItems: "center",
    padding: 36,
    gap: 6,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  emptySub: {
    fontSize: 13.5,
    color: ELAKA_COLORS.muted,
    textAlign: "center",
  },
  fab: {
    position: "absolute",
    right: 18,
    bottom: 18,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: ELAKA_COLORS.skyBlue,
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderRadius: 99,
    shadowColor: "#0F172A",
    shadowOpacity: 0.16,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 5,
  },
  fabText: {
    color: "#FFFFFF",
    fontWeight: "800",
    fontSize: 14.5,
  },
});
