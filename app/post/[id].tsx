import React, { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { AvatarCircle } from "@/components/elaka-ui";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useElaka } from "@/lib/elaka-context";
import { resolveAssetUrl } from "@/lib/elaka-device";
import { trpc } from "@/lib/trpc";
import {
  COMMUNITY_TOPICS,
  ELAKA_COLORS,
  formatDistance,
  formatRelativeTime,
} from "@/shared/elaka";

export default function CommunityPostDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { refreshSession } = useElaka();
  const numericId = Number(id);

  const [commentText, setCommentText] = useState("");
  const [badgeModalOpen, setBadgeModalOpen] = useState(false);

  const utils = trpc.useUtils();
  const postQuery = trpc.elaka.community.byId.useQuery(
    { id: numericId },
    { enabled: Number.isFinite(numericId) && numericId > 0 },
  );

  const likeMutation = trpc.elaka.community.toggleLike.useMutation({
    onSuccess: () => {
      void postQuery.refetch();
      void utils.elaka.community.feed.invalidate();
    },
  });

  const commentMutation = trpc.elaka.community.addComment.useMutation({
    onSuccess: (res) => {
      setCommentText("");
      void postQuery.refetch();
      void utils.elaka.community.feed.invalidate();
      if (res.unlockedFirstBadge) {
        setBadgeModalOpen(true);
        void refreshSession();
      }
    },
  });

  const post = postQuery.data;

  const handleSendComment = () => {
    if (!post || !commentText.trim()) return;
    commentMutation.mutate({ postId: post.id, body: commentText.trim() });
  };

  if (postQuery.isLoading || !post) {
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

  const topicMeta = COMMUNITY_TOPICS.find((t) => t.id === post.topic);
  const imgUri = resolveAssetUrl(post.imageUrl);

  return (
    <ScreenContainer edges={["top", "bottom", "left", "right"]}>
      <View style={styles.topBar}>
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.7 }]}
        >
          <IconSymbol name="chevron.left" size={24} color={ELAKA_COLORS.ink} />
          <Text style={styles.backText}>Community</Text>
        </Pressable>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={styles.postCard}>
            <View style={styles.topicRow}>
              <View style={styles.topicPill}>
                <Text style={styles.topicText}>
                  {topicMeta ? `${topicMeta.label} · ${topicMeta.bn}` : post.topic}
                </Text>
              </View>
              <Text style={styles.metaText}>
                {post.neighborhoodNameEn} · {formatDistance(post.distanceKm)}
              </Text>
            </View>

            <View style={styles.authorRow}>
              <AvatarCircle name={post.authorName} color={post.authorAvatarColor} size={36} />
              <View>
                <Text style={styles.authorName}>{post.authorName}</Text>
                <Text style={styles.authorMeta}>
                  Trust {(post.authorTrustTenths / 10).toFixed(1)}° ·{" "}
                  {formatRelativeTime(post.createdAt)}
                </Text>
              </View>
            </View>

            <Text style={styles.title}>{post.title}</Text>
            <Text style={styles.body}>{post.body}</Text>

            {imgUri ? (
              <Image source={{ uri: imgUri }} style={styles.postImage} contentFit="cover" />
            ) : null}

            <View style={styles.reactionsRow}>
              <Pressable
                onPress={() => likeMutation.mutate({ postId: post.id })}
                style={({ pressed }) => [
                  styles.likePill,
                  post.isLiked && styles.likePillActive,
                  pressed && { opacity: 0.8 },
                ]}
              >
                <IconSymbol
                  name={post.isLiked ? "hand.thumbsup.fill" : "hand.thumbsup"}
                  size={16}
                  color={post.isLiked ? "#FFFFFF" : ELAKA_COLORS.skyBlueDark}
                />
                <Text style={[styles.likeText, post.isLiked && { color: "#FFFFFF" }]}>
                  Helpful · {post.likesCount}
                </Text>
              </Pressable>
              <Text style={styles.commentsHeader}>
                {post.comments.length} {post.comments.length === 1 ? "Comment" : "Comments"}
              </Text>
            </View>
          </View>

          {/* Comment Thread */}
          <View style={styles.commentsSection}>
            {post.comments.length === 0 ? (
              <Text style={styles.emptyComments}>
                Be the first neighbor to reply and unlock your পাড়ার সাথী badge!
              </Text>
            ) : (
              post.comments.map((c) => (
                <View key={c.id} style={styles.commentCard}>
                  <AvatarCircle name={c.authorName} color={c.authorAvatarColor} size={30} />
                  <View style={{ flex: 1, gap: 3 }}>
                    <View style={styles.commentMetaRow}>
                      <Text style={styles.commentAuthor}>{c.authorName}</Text>
                      <Text style={styles.commentTime}>{formatRelativeTime(c.createdAt)}</Text>
                    </View>
                    <Text style={styles.commentBody}>{c.body}</Text>
                  </View>
                </View>
              ))
            )}
          </View>
        </ScrollView>

        {/* Reply Bar */}
        <View style={styles.replyBar}>
          <TextInput
            value={commentText}
            onChangeText={setCommentText}
            placeholder="Write a helpful neighbor reply..."
            placeholderTextColor={ELAKA_COLORS.muted}
            style={styles.replyInput}
          />
          <Pressable
            onPress={handleSendComment}
            disabled={commentMutation.isPending || !commentText.trim()}
            style={({ pressed }) => [
              styles.sendBtn,
              (!commentText.trim() || commentMutation.isPending) && { opacity: 0.45 },
              pressed && { opacity: 0.85 },
            ]}
          >
            <IconSymbol name="paperplane.fill" size={18} color="#FFFFFF" />
          </Pressable>
        </View>
      </KeyboardAvoidingView>

      {/* First-Contribution Badge Celebration */}
      <Modal
        visible={badgeModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setBadgeModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.badgeCard}>
            <View style={styles.badgeCircle}>
              <IconSymbol name="sparkles" size={34} color={ELAKA_COLORS.scarletRed} />
            </View>
            <Text style={styles.badgeTitle}>পাড়ার সাথী · Badge Unlocked!</Text>
            <Text style={styles.badgeDesc}>
              Thank you for joining your neighborhood conversation! Your Elaka Trust Score rose by
              +0.2°.
            </Text>
            <Pressable
              onPress={() => setBadgeModalOpen(false)}
              style={({ pressed }) => [styles.badgeBtn, pressed && { opacity: 0.85 }]}
            >
              <Text style={styles.badgeBtnText}>Awesome!</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 11,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderBottomWidth: 1,
    borderBottomColor: ELAKA_COLORS.border,
  },
  backBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  backText: {
    fontSize: 15,
    fontWeight: "700",
    color: ELAKA_COLORS.ink,
  },
  centerBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  scrollContent: {
    padding: 14,
    gap: 12,
    paddingBottom: 24,
  },
  postCard: {
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    gap: 10,
  },
  topicRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  topicPill: {
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 7,
  },
  topicText: {
    fontSize: 11.5,
    fontWeight: "800",
    color: ELAKA_COLORS.skyBlueDark,
  },
  metaText: {
    fontSize: 12,
    color: ELAKA_COLORS.muted,
    fontWeight: "600",
  },
  authorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  authorName: {
    fontSize: 14.5,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  authorMeta: {
    fontSize: 12,
    color: ELAKA_COLORS.muted,
  },
  title: {
    fontSize: 19,
    fontWeight: "900",
    color: ELAKA_COLORS.ink,
    lineHeight: 26,
  },
  body: {
    fontSize: 15,
    lineHeight: 22,
    color: ELAKA_COLORS.inkSecondary,
  },
  postImage: {
    width: "100%",
    height: 210,
    borderRadius: 12,
  },
  reactionsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: ELAKA_COLORS.border,
  },
  likePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 99,
  },
  likePillActive: {
    backgroundColor: ELAKA_COLORS.skyBlue,
  },
  likeText: {
    fontSize: 13,
    fontWeight: "800",
    color: ELAKA_COLORS.skyBlueDark,
  },
  commentsHeader: {
    fontSize: 13,
    fontWeight: "700",
    color: ELAKA_COLORS.muted,
  },
  commentsSection: {
    gap: 8,
  },
  emptyComments: {
    textAlign: "center",
    color: ELAKA_COLORS.muted,
    fontSize: 13,
    paddingVertical: 18,
  },
  commentCard: {
    flexDirection: "row",
    gap: 10,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
  },
  commentMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  commentAuthor: {
    fontSize: 13.5,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  commentTime: {
    fontSize: 11.5,
    color: ELAKA_COLORS.muted,
  },
  commentBody: {
    fontSize: 14,
    lineHeight: 20,
    color: ELAKA_COLORS.inkSecondary,
  },
  replyBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderTopWidth: 1,
    borderTopColor: ELAKA_COLORS.border,
  },
  replyInput: {
    flex: 1,
    height: 44,
    backgroundColor: ELAKA_COLORS.cloudWhite,
    borderRadius: 22,
    paddingHorizontal: 16,
    fontSize: 14.5,
    color: ELAKA_COLORS.ink,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: ELAKA_COLORS.skyBlue,
    alignItems: "center",
    justifyContent: "center",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.55)",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  badgeCard: {
    width: "100%",
    maxWidth: 340,
    backgroundColor: "#FFFFFF",
    borderRadius: 22,
    padding: 24,
    alignItems: "center",
    gap: 12,
  },
  badgeCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: ELAKA_COLORS.scarletRedSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeTitle: {
    fontSize: 19,
    fontWeight: "900",
    color: ELAKA_COLORS.ink,
    textAlign: "center",
  },
  badgeDesc: {
    fontSize: 14,
    lineHeight: 20,
    color: ELAKA_COLORS.inkSecondary,
    textAlign: "center",
  },
  badgeBtn: {
    backgroundColor: ELAKA_COLORS.skyBlue,
    paddingHorizontal: 28,
    paddingVertical: 12,
    borderRadius: 12,
    marginTop: 4,
  },
  badgeBtnText: {
    color: "#FFFFFF",
    fontWeight: "800",
    fontSize: 14.5,
  },
});
