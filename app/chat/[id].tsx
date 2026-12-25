import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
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
import { IconSymbol } from "@/components/ui/icon-symbol";
import { getApiBaseUrl } from "@/constants/oauth";
import { getCurrentFirebaseIdToken } from "@/lib/firebase-phone-auth";
import { getOrCreateDeviceId, resolveAssetUrl } from "@/lib/elaka-device";
import { trpc } from "@/lib/trpc";
import {
  CHAT_QUICK_REPLIES,
  ELAKA_COLORS,
  formatBdt,
  formatRelativeTime,
} from "@/shared/elaka";

export default function ChatRoomScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const threadId = Number(id);
  const [draft, setDraft] = useState("");
  const [uploadingImage, setUploadingImage] = useState(false);
  const [chatMediaHeaders, setChatMediaHeaders] = useState<Record<string, string> | null>(null);
  const listRef = useRef<FlatList>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([getCurrentFirebaseIdToken(), getOrCreateDeviceId()])
      .then(([token, deviceId]) => {
        if (!token) throw new Error("Chat media authentication is unavailable.");
        if (active) {
          setChatMediaHeaders({
            "x-firebase-id-token": token,
            "x-elaka-device-id": deviceId,
          });
        }
      })
      .catch(() => {
        if (active) setChatMediaHeaders(null);
      });
    return () => {
      active = false;
    };
  }, []);

  const utils = trpc.useUtils();
  const threadQuery = trpc.elaka.chats.messages.useQuery(
    { threadId },
    {
      enabled: Number.isFinite(threadId) && threadId > 0,
      refetchInterval: 3_000,
    },
  );

  const sendMutation = trpc.elaka.chats.send.useMutation({
    onSuccess: () => {
      setDraft("");
      void threadQuery.refetch();
      void utils.elaka.chats.list.invalidate();
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 120);
    },
  });
  const { pickAndUpload } = useElakaImageUpload();

  const handleSend = (text?: string) => {
    const body = (text ?? draft).trim();
    if (!body || sendMutation.isPending) return;
    sendMutation.mutate({ threadId, body });
  };

  const handleSendImage = async () => {
    if (uploadingImage || sendMutation.isPending) return;
    setUploadingImage(true);
    try {
      const uploaded = await pickAndUpload();
      if (uploaded) {
        sendMutation.mutate({
          threadId,
          body: draft.trim() || undefined,
          imageUrl: uploaded.storagePath,
        });
      }
    } catch {
      // The picker/helper provides a native cancellation-safe flow; leave the composer usable.
    } finally {
      setUploadingImage(false);
    }
  };

  if (threadQuery.isLoading || !threadQuery.data) {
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

  const { thread, messages } = threadQuery.data;
  const thumb = resolveAssetUrl(thread.listingImageUrl);

  return (
    <ScreenContainer edges={["top", "bottom", "left", "right"]}>
      {/* Peer Header */}
      <View style={styles.topBar}>
        <Pressable
          onPress={() => router.back()}
          style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.7 }]}
        >
          <IconSymbol name="chevron.left" size={24} color={ELAKA_COLORS.ink} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={styles.peerName}>{thread.peerName}</Text>
          <Text style={styles.peerTrust}>
            Verified Neighbor · Trust {(thread.peerTrustTenths / 10).toFixed(1)}°
          </Text>
        </View>
      </View>

      {/* Pinned Listing Card */}
      <Pressable
        onPress={() =>
          router.push({ pathname: "/listing/[id]", params: { id: String(thread.listingId) } })
        }
        style={({ pressed }) => [styles.pinnedCard, pressed && { opacity: 0.9 }]}
      >
        {thumb ? (
          <Image source={{ uri: thumb }} style={styles.pinnedThumb} contentFit="cover" />
        ) : (
          <View style={[styles.pinnedThumb, styles.thumbFallback]}>
            <IconSymbol name="photo" size={18} color={ELAKA_COLORS.skyBlue} />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text style={styles.pinnedTitle} numberOfLines={1}>
            {thread.listingTitle}
          </Text>
          <Text style={styles.pinnedPrice}>
            {formatBdt(thread.listingPriceBdt, thread.listingIsFree)}
            {thread.meetupLandmark ? ` · ${thread.meetupLandmark}` : ""}
          </Text>
        </View>
        <IconSymbol name="chevron.right" size={18} color={ELAKA_COLORS.muted} />
      </Pressable>

      {/* Meetup Safety Banner */}
      <View style={styles.safetyStrip}>
        <IconSymbol name="shield.fill" size={14} color={ELAKA_COLORS.skyBlueDark} />
        <Text style={styles.safetyText}>
          Meet in a public daytime spot. Inspect before paying cash, bKash, or Nagad.
        </Text>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <FlatList
          ref={listRef}
          data={messages}
          keyExtractor={(m) => String(m.id)}
          contentContainerStyle={styles.msgList}
          ListEmptyComponent={
            <View style={styles.emptyChat}>
              <Text style={styles.emptyChatText}>
                Say Assalamu Alaikum or tap a quick message below to arrange a neighborhood meetup!
              </Text>
            </View>
          }
          renderItem={({ item }) => (
            <View
              style={[
                styles.bubbleWrap,
                item.isMine ? styles.bubbleWrapMine : styles.bubbleWrapPeer,
              ]}
            >
              <View
                style={[styles.bubble, item.isMine ? styles.bubbleMine : styles.bubblePeer]}
              >
                {item.imageUrl ? (
                  <Image
                    source={{
                      uri: `${getApiBaseUrl()}${item.imageUrl}`,
                      headers: chatMediaHeaders ?? undefined,
                    }}
                    style={styles.messageImage}
                    contentFit="cover"
                  />
                ) : null}
                {item.body !== "[Image]" ? (
                  <Text
                    style={[
                      styles.bubbleText,
                      item.isMine ? { color: "#FFFFFF" } : { color: ELAKA_COLORS.ink },
                    ]}
                  >
                    {item.body}
                  </Text>
                ) : null}
              </View>
              <Text style={styles.msgTime}>{formatRelativeTime(item.createdAt)}</Text>
            </View>
          )}
        />

        {/* Quick Reply Suggestion Chips */}
        <View style={styles.quickStrip}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.quickScroll}
          >
            {CHAT_QUICK_REPLIES.map((qr) => (
              <Pressable
                key={qr}
                onPress={() => handleSend(qr)}
                style={({ pressed }) => [styles.quickChip, pressed && { opacity: 0.75 }]}
              >
                <Text style={styles.quickChipText}>{qr}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>

        {/* Composer */}
        <View style={styles.composer}>
          <Pressable onPress={handleSendImage} disabled={uploadingImage || sendMutation.isPending} style={styles.attachBtn}>
            {uploadingImage ? <ActivityIndicator size="small" color={ELAKA_COLORS.skyBlue} /> : <IconSymbol name="photo" size={19} color={ELAKA_COLORS.skyBlue} />}
          </Pressable>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="Type a message · মেসেজ লিখুন..."
            placeholderTextColor={ELAKA_COLORS.muted}
            style={styles.input}
            onSubmitEditing={() => handleSend()}
          />
          <Pressable
            onPress={() => handleSend()}
            disabled={sendMutation.isPending || !draft.trim()}
            style={({ pressed }) => [
              styles.sendBtn,
              (!draft.trim() || sendMutation.isPending) && { opacity: 0.45 },
              pressed && { opacity: 0.85 },
            ]}
          >
            <IconSymbol name="paperplane.fill" size={18} color="#FFFFFF" />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderBottomWidth: 1,
    borderBottomColor: ELAKA_COLORS.border,
  },
  backBtn: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  peerName: {
    fontSize: 16,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  peerTrust: {
    fontSize: 11.5,
    color: ELAKA_COLORS.skyBlueDark,
    fontWeight: "600",
  },
  pinnedCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 9,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderBottomWidth: 1,
    borderBottomColor: ELAKA_COLORS.border,
  },
  pinnedThumb: {
    width: 42,
    height: 42,
    borderRadius: 9,
  },
  thumbFallback: {
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  pinnedTitle: {
    fontSize: 13.5,
    fontWeight: "700",
    color: ELAKA_COLORS.ink,
  },
  pinnedPrice: {
    fontSize: 12,
    fontWeight: "700",
    color: ELAKA_COLORS.skyBlueDark,
    marginTop: 1,
  },
  safetyStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 7,
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
  },
  safetyText: {
    flex: 1,
    fontSize: 11.5,
    color: ELAKA_COLORS.inkSecondary,
    fontWeight: "600",
  },
  centerBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  msgList: {
    padding: 14,
    gap: 10,
    flexGrow: 1,
  },
  emptyChat: {
    padding: 24,
    alignItems: "center",
  },
  emptyChatText: {
    fontSize: 13.5,
    color: ELAKA_COLORS.muted,
    textAlign: "center",
    lineHeight: 20,
  },
  bubbleWrap: {
    maxWidth: "80%",
    gap: 3,
  },
  bubbleWrapMine: {
    alignSelf: "flex-end",
    alignItems: "flex-end",
  },
  bubbleWrapPeer: {
    alignSelf: "flex-start",
    alignItems: "flex-start",
  },
  bubble: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
  },
  bubbleMine: {
    backgroundColor: ELAKA_COLORS.skyBlue,
    borderBottomRightRadius: 4,
  },
  bubblePeer: {
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    borderBottomLeftRadius: 4,
  },
  bubbleText: {
    fontSize: 14.5,
    lineHeight: 20,
  },
  msgTime: {
    fontSize: 10.5,
    color: ELAKA_COLORS.muted,
  },
  quickStrip: {
    backgroundColor: ELAKA_COLORS.cloudWhite,
    borderTopWidth: 1,
    borderTopColor: ELAKA_COLORS.border,
  },
  quickScroll: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  quickChip: {
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.skyBlue,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
  },
  quickChipText: {
    fontSize: 12,
    fontWeight: "700",
    color: ELAKA_COLORS.skyBlueDark,
  },
  composer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderTopWidth: 1,
    borderTopColor: ELAKA_COLORS.border,
  },
  input: {
    flex: 1,
    height: 44,
    backgroundColor: ELAKA_COLORS.cloudWhite,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    borderRadius: 22,
    paddingHorizontal: 16,
    fontSize: 14.5,
    color: ELAKA_COLORS.ink,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: ELAKA_COLORS.scarletRed,
    alignItems: "center",
    justifyContent: "center",
  },
  attachBtn: { width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: ELAKA_COLORS.border, backgroundColor: ELAKA_COLORS.cloudWhite, alignItems: "center", justifyContent: "center" },
  messageImage: { width: 210, height: 160, borderRadius: 12, marginBottom: 4 },
});
import { useElakaImageUpload } from "@/lib/elaka-media";
