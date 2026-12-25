import React, { useRef, useState } from "react";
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
import { useRouter } from "expo-router";
import { AvatarCircle } from "@/components/elaka-ui";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useElakaImageUpload } from "@/lib/elaka-media";
import { resolveAssetUrl } from "@/lib/elaka-device";
import { trpc } from "@/lib/trpc";
import {
  CHAT_QUICK_REPLIES,
  ELAKA_COLORS,
  formatBdt,
  formatRelativeTime,
} from "@/shared/elaka";

type DesktopChat = {
  id: number;
  listingId: number;
  listingTitle: string;
  listingPriceBdt: number;
  listingIsFree: boolean;
  listingImageUrl: string | null;
  neighborhoodNameEn: string;
  peerName: string;
  peerAvatarColor: string;
  peerTrustTenths: number;
};

export function DesktopChatPanel({
  chat,
  compact = false,
}: {
  chat: DesktopChat | null;
  compact?: boolean;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState("");
  const [uploadingImage, setUploadingImage] = useState(false);
  const listRef = useRef<FlatList>(null);
  const utils = trpc.useUtils();
  const threadId = chat?.id ?? 0;
  const threadQuery = trpc.elaka.chats.messages.useQuery(
    { threadId },
    { enabled: threadId > 0, refetchInterval: 3_000 },
  );
  const sendMutation = trpc.elaka.chats.send.useMutation({
    onSuccess: () => {
      setDraft("");
      void threadQuery.refetch();
      void utils.elaka.chats.list.invalidate();
      setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 100);
    },
  });
  const { pickAndUpload } = useElakaImageUpload();

  if (!chat) {
    return (
      <View style={styles.emptyPanel}>
        <View style={styles.emptyIcon}>
          <IconSymbol name="message.fill" size={28} color={ELAKA_COLORS.skyBlue} />
        </View>
        <Text style={styles.emptyTitle}>Select a conversation</Text>
        <Text style={styles.emptySub}>Your neighbor chat will open here on desktop.</Text>
      </View>
    );
  }

  const data = threadQuery.data;
  const thread = data?.thread;
  const thumb = resolveAssetUrl(thread?.listingImageUrl ?? chat.listingImageUrl);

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
        sendMutation.mutate({ threadId, body: draft.trim() || undefined, imageUrl: uploaded.url });
      }
    } finally {
      setUploadingImage(false);
    }
  };

  return (
    <View style={styles.panel}>
      <View style={[styles.header, compact && styles.compactHeader]}>
        <AvatarCircle name={chat.peerName} color={chat.peerAvatarColor} size={compact ? 34 : 40} />
        <View style={styles.headerCopy}>
          <Text style={styles.peerName}>{chat.peerName}</Text>
          <Text style={styles.peerTrust} numberOfLines={1}>
            Verified Neighbor · Trust {(chat.peerTrustTenths / 10).toFixed(1)}° · {chat.neighborhoodNameEn}
          </Text>
        </View>
        {!compact ? (
          <Pressable
            onPress={() => router.push({ pathname: "/chat/[id]", params: { id: String(chat.id) } })}
            style={styles.fullChatBtn}
          >
            <Text style={styles.fullChatText}>Open full view</Text>
          </Pressable>
        ) : null}
      </View>

      <Pressable
        onPress={() => router.push({ pathname: "/listing/[id]", params: { id: String(chat.listingId) } })}
        style={[styles.listingCard, compact && styles.compactListingCard]}
      >
        {thumb ? (
          <Image source={{ uri: thumb }} style={styles.listingThumb} contentFit="cover" />
        ) : (
          <View style={[styles.listingThumb, styles.thumbFallback]}>
            <IconSymbol name="photo" size={18} color={ELAKA_COLORS.skyBlue} />
          </View>
        )}
        <View style={styles.listingCopy}>
          <Text style={styles.listingTitle} numberOfLines={1}>{chat.listingTitle}</Text>
          <Text style={styles.listingPrice}>{formatBdt(chat.listingPriceBdt, chat.listingIsFree)}</Text>
        </View>
        <IconSymbol name="chevron.right" size={17} color={ELAKA_COLORS.muted} />
      </Pressable>

      <View style={styles.safetyStrip}>
        <IconSymbol name="shield.fill" size={14} color={ELAKA_COLORS.skyBlueDark} />
        <Text style={styles.safetyText} numberOfLines={compact ? 1 : undefined}>Meet in a public daytime spot. Inspect before paying cash, bKash, or Nagad.</Text>
      </View>

      <KeyboardAvoidingView style={styles.threadArea} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        {threadQuery.isLoading || !data ? (
          <View style={styles.loading}><ActivityIndicator size="large" color={ELAKA_COLORS.skyBlue} /></View>
        ) : (
          <FlatList
            ref={listRef}
            data={data.messages}
            keyExtractor={(item) => String(item.id)}
            contentContainerStyle={[styles.messages, compact && styles.compactMessages]}
            ListEmptyComponent={<Text style={styles.emptyMessages}>Start with a quick message below to arrange a local meetup.</Text>}
            renderItem={({ item }) => (
              <View style={[styles.bubbleWrap, item.isMine ? styles.mineWrap : styles.peerWrap]}>
                <View style={[styles.bubble, compact && styles.compactBubble, item.isMine ? styles.mineBubble : styles.peerBubble]}>
                  {item.imageUrl ? <Image source={{ uri: resolveAssetUrl(item.imageUrl)! }} style={[styles.messageImage, compact && styles.compactMessageImage]} contentFit="cover" /> : null}
                  {item.body !== "[Image]" ? <Text style={[styles.bubbleText, compact && styles.compactBubbleText, item.isMine && styles.mineText]}>{item.body}</Text> : null}
                </View>
                <Text style={styles.messageTime}>{formatRelativeTime(item.createdAt)}</Text>
              </View>
            )}
          />
        )}

        <View style={styles.quickStrip}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.quickScroll}>
            {CHAT_QUICK_REPLIES.map((reply) => (
              <Pressable key={reply} onPress={() => handleSend(reply)} style={styles.quickChip}>
                <Text style={styles.quickText}>{reply}</Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>

        <View style={[styles.composer, compact && styles.compactComposer]}>
          <Pressable onPress={handleSendImage} disabled={uploadingImage || sendMutation.isPending} style={styles.attachBtn}>
            {uploadingImage ? <ActivityIndicator size="small" color={ELAKA_COLORS.skyBlue} /> : <IconSymbol name="photo" size={18} color={ELAKA_COLORS.skyBlue} />}
          </Pressable>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="Type a message · মেসেজ লিখুন..."
            placeholderTextColor={ELAKA_COLORS.muted}
            style={[styles.input, compact && styles.compactInput]}
            onSubmitEditing={() => handleSend()}
          />
          <Pressable onPress={() => handleSend()} disabled={!draft.trim() || sendMutation.isPending} style={[styles.sendBtn, compact && styles.compactSendBtn, (!draft.trim() || sendMutation.isPending) && styles.sendDisabled]}>
            <IconSymbol name="paperplane.fill" size={17} color="#FFFFFF" />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { flex: 1, minWidth: 0, backgroundColor: ELAKA_COLORS.cardWhite, borderWidth: 1, borderColor: ELAKA_COLORS.border, borderRadius: 16, overflow: "hidden" },
  emptyPanel: { flex: 1, minWidth: 360, alignItems: "center", justifyContent: "center", gap: 8, padding: 24, backgroundColor: ELAKA_COLORS.cardWhite, borderWidth: 1, borderColor: ELAKA_COLORS.border, borderRadius: 16 },
  emptyIcon: { width: 62, height: 62, borderRadius: 31, alignItems: "center", justifyContent: "center", backgroundColor: ELAKA_COLORS.skyBlueSoft },
  emptyTitle: { fontSize: 17, fontWeight: "800", color: ELAKA_COLORS.ink },
  emptySub: { fontSize: 13, color: ELAKA_COLORS.muted },
  header: { flexDirection: "row", alignItems: "center", gap: 10, padding: 14, borderBottomWidth: 1, borderBottomColor: ELAKA_COLORS.border },
  compactHeader: { padding: 10, gap: 8 },
  headerCopy: { flex: 1 },
  peerName: { fontSize: 16, fontWeight: "800", color: ELAKA_COLORS.ink },
  peerTrust: { fontSize: 11.5, color: ELAKA_COLORS.skyBlueDark, marginTop: 2 },
  fullChatBtn: { minHeight: 44, paddingHorizontal: 11, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: ELAKA_COLORS.skyBlueSoft },
  fullChatText: { fontSize: 11.5, fontWeight: "800", color: ELAKA_COLORS.skyBlueDark },
  listingCard: { flexDirection: "row", alignItems: "center", gap: 10, padding: 10, backgroundColor: ELAKA_COLORS.cloudWhite, borderBottomWidth: 1, borderBottomColor: ELAKA_COLORS.border },
  compactListingCard: { padding: 8, gap: 8 },
  listingThumb: { width: 42, height: 42, borderRadius: 9 },
  thumbFallback: { alignItems: "center", justifyContent: "center", backgroundColor: ELAKA_COLORS.skyBlueSoft },
  listingCopy: { flex: 1 },
  listingTitle: { fontSize: 13.5, fontWeight: "800", color: ELAKA_COLORS.ink },
  listingPrice: { fontSize: 12, fontWeight: "700", color: ELAKA_COLORS.skyBlueDark, marginTop: 2 },
  safetyStrip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: ELAKA_COLORS.skyBlueSoft },
  safetyText: { flex: 1, fontSize: 11.5, color: ELAKA_COLORS.inkSecondary, fontWeight: "600" },
  threadArea: { flex: 1 },
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
  messages: { padding: 14, gap: 9, flexGrow: 1 },
  compactMessages: { padding: 10, gap: 7 },
  emptyMessages: { padding: 24, textAlign: "center", color: ELAKA_COLORS.muted, fontSize: 13.5, lineHeight: 20 },
  bubbleWrap: { maxWidth: "80%", gap: 3 },
  mineWrap: { alignSelf: "flex-end", alignItems: "flex-end" },
  peerWrap: { alignSelf: "flex-start", alignItems: "flex-start" },
  bubble: { paddingHorizontal: 13, paddingVertical: 9, borderRadius: 15 },
  compactBubble: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 13 },
  mineBubble: { backgroundColor: ELAKA_COLORS.skyBlue, borderBottomRightRadius: 4 },
  peerBubble: { backgroundColor: ELAKA_COLORS.cloudWhite, borderWidth: 1, borderColor: ELAKA_COLORS.border, borderBottomLeftRadius: 4 },
  bubbleText: { fontSize: 14, lineHeight: 19, color: ELAKA_COLORS.ink },
  mineText: { color: "#FFFFFF" },
  messageImage: { width: 190, height: 140, borderRadius: 10, marginBottom: 3 },
  compactMessageImage: { width: 150, height: 110 },
  messageTime: { fontSize: 10.5, color: ELAKA_COLORS.muted },
  compactBubbleText: { fontSize: 13, lineHeight: 17 },
  quickStrip: { borderTopWidth: 1, borderTopColor: ELAKA_COLORS.border, backgroundColor: ELAKA_COLORS.cloudWhite },
  quickScroll: { paddingHorizontal: 10, paddingVertical: 7, gap: 7 },
  quickChip: { minHeight: 40, alignItems: "center", justifyContent: "center", paddingHorizontal: 10, paddingVertical: 6, borderRadius: 99, borderWidth: 1, borderColor: ELAKA_COLORS.skyBlue, backgroundColor: ELAKA_COLORS.cardWhite },
  quickText: { fontSize: 11.5, fontWeight: "700", color: ELAKA_COLORS.skyBlueDark },
  composer: { flexDirection: "row", alignItems: "center", gap: 8, padding: 10, borderTopWidth: 1, borderTopColor: ELAKA_COLORS.border, backgroundColor: ELAKA_COLORS.cardWhite },
  compactComposer: { gap: 6, padding: 8 },
  attachBtn: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: ELAKA_COLORS.border, backgroundColor: ELAKA_COLORS.cloudWhite },
  input: { flex: 1, height: 44, borderRadius: 22, paddingHorizontal: 15, borderWidth: 1, borderColor: ELAKA_COLORS.border, backgroundColor: ELAKA_COLORS.cloudWhite, color: ELAKA_COLORS.ink, fontSize: 14 },
  compactInput: { height: 44, borderRadius: 22, paddingHorizontal: 12, fontSize: 13 },
  sendBtn: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: ELAKA_COLORS.scarletRed },
  compactSendBtn: { width: 44, height: 44, borderRadius: 22 },
  sendDisabled: { opacity: 0.45 },
});
