import React from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { AvatarCircle } from "@/components/elaka-ui";
import { DesktopChatPanel } from "@/components/desktop-chat-panel";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useElaka } from "@/lib/elaka-context";
import { resolveAssetUrl } from "@/lib/elaka-device";
import { trpc } from "@/lib/trpc";
import { ELAKA_COLORS, formatBdt, formatRelativeTime } from "@/shared/elaka";

export default function ChatsScreen() {
  const router = useRouter();
  const { user } = useElaka();
  const { width } = useWindowDimensions();
  const { id: selectedId } = useLocalSearchParams<{ id?: string }>();
  const isWideWeb = width >= 900;
  const isSplitWeb = width >= 700;
  const isTabletSplit = isSplitWeb && !isWideWeb;

  const chatsQuery = trpc.elaka.chats.list.useQuery(undefined, {
    enabled: Boolean(user),
    refetchInterval: 10_000,
  });
  const requestsQuery = trpc.elaka.chats.listRequests.useQuery(
    { direction: "incoming", status: "pending" },
    { enabled: Boolean(user), refetchInterval: 10_000 },
  );
  const respondMutation = trpc.elaka.chats.respondToRequest.useMutation({
    onSuccess: (result) => {
      void requestsQuery.refetch();
      void chatsQuery.refetch();
      if (result.threadId) router.setParams({ id: String(result.threadId) });
    },
    onError: (error) => Alert.alert("Could not update request", error.message),
  });

  if (!user) return null;

  return (
    <ScreenContainer edges={["top", "left", "right"]}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Chats · চ্যাট</Text>
        <Text style={styles.headerSub}>Safe neighbor-to-neighbor conversations</Text>
      </View>

      {(requestsQuery.data ?? []).length > 0 ? (
        <View style={styles.requestsPanel}>
          <Text style={styles.requestsTitle}>Chat Requests · চ্যাট অনুরোধ</Text>
          {(requestsQuery.data ?? []).map((request) => {
            const requester = request.requester;
            if (!requester) return null;
            return (
              <View key={request.id} style={styles.requestRow}>
                <AvatarCircle name={requester.displayName} color={requester.avatarColor} size={40} />
                <View style={styles.requestMid}>
                  <Text style={styles.requestName}>{requester.displayName}</Text>
                  <Text style={styles.requestMeta}>
                    {requester.publicUserId} wants to chat
                    {request.listingTitle ? ` about ${request.listingTitle}` : ""}
                  </Text>
                  {request.initialMessage ? <Text style={styles.requestMessage} numberOfLines={1}>{request.initialMessage}</Text> : null}
                </View>
                <View style={styles.requestActions}>
                  <Pressable onPress={() => respondMutation.mutate({ requestId: request.id, status: "accepted" })} disabled={respondMutation.isPending} style={styles.acceptButton}>
                    <Text style={styles.acceptText}>Accept</Text>
                  </Pressable>
                  <Pressable onPress={() => respondMutation.mutate({ requestId: request.id, status: "declined" })} disabled={respondMutation.isPending} style={styles.declineButton}>
                    <Text style={styles.declineText}>Decline</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </View>
      ) : null}

      {chatsQuery.isLoading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={ELAKA_COLORS.skyBlue} />
        </View>
      ) : (
        <View style={isSplitWeb ? styles.workspace : styles.mobileList}>
          <FlatList
          style={isSplitWeb ? (isTabletSplit ? styles.tabletListPane : styles.desktopListPane) : undefined}
          data={chatsQuery.data ?? []}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={[styles.listContent, isSplitWeb && styles.splitListContent]}
          refreshControl={
            <RefreshControl
              refreshing={chatsQuery.isRefetching}
              onRefresh={() => {
                void chatsQuery.refetch();
              }}
              tintColor={ELAKA_COLORS.skyBlue}
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <View style={styles.emptyIconWrap}>
                <IconSymbol name="message.fill" size={30} color={ELAKA_COLORS.skyBlue} />
              </View>
              <Text style={styles.emptyTitle}>No chats yet · এখনো কোনো চ্যাট নেই</Text>
              <Text style={styles.emptySub}>
                Open any listing on the Home feed and tap “Chat with Neighbor” to arrange a safe
                local meetup.
              </Text>
              <Pressable
                onPress={() => router.push("/(tabs)")}
                style={({ pressed }) => [styles.browseBtn, pressed && { opacity: 0.85 }]}
              >
                <Text style={styles.browseBtnText}>Browse Local Marketplace</Text>
              </Pressable>
            </View>
          }
          renderItem={({ item }) => {
            const thumb = resolveAssetUrl(item.listingImageUrl);
            return (
              <Pressable
                onPress={() => {
                  if (isSplitWeb) {
                    router.setParams({ id: String(item.id) });
                  } else {
                    router.push({ pathname: "/chat/[id]", params: { id: String(item.id) } });
                  }
                }}
                style={({ pressed }) => [
                  styles.threadCard,
                  selectedId === String(item.id) && styles.threadCardSelected,
                  pressed && { opacity: 0.9 },
                ]}
              >
                <AvatarCircle name={item.peerName} color={item.peerAvatarColor} size={46} />

                <View style={styles.threadMid}>
                  <View style={styles.threadTopRow}>
                    <Text style={styles.peerName} numberOfLines={1}>
                      {item.peerName}
                    </Text>
                    <Text style={styles.nbLabel}>
                      {item.neighborhoodNameEn} · {formatRelativeTime(item.lastMessageAt)}
                    </Text>
                  </View>

                  <Text style={styles.lastMsg} numberOfLines={1}>
                    {item.lastMessageText}
                  </Text>

                  <Text style={styles.listingMeta} numberOfLines={1}>
                    {item.listingTitle} · {formatBdt(item.listingPriceBdt, item.listingIsFree)}
                  </Text>
                </View>

                <View style={styles.threadRight}>
                  {thumb ? (
                    <Image source={{ uri: thumb }} style={styles.miniThumb} contentFit="cover" />
                  ) : (
                    <View style={[styles.miniThumb, styles.miniThumbFallback]}>
                      <IconSymbol name="photo" size={18} color={ELAKA_COLORS.skyBlue} />
                    </View>
                  )}
                  {item.unreadCount > 0 ? (
                    <View style={styles.unreadPill}>
                      <Text style={styles.unreadText}>{item.unreadCount}</Text>
                    </View>
                  ) : null}
                </View>
              </Pressable>
            );
          }}
          />
          {isSplitWeb ? (
            <DesktopChatPanel
              chat={(chatsQuery.data ?? []).find((item) => String(item.id) === selectedId) ?? null}
              compact={isTabletSplit}
            />
          ) : null}
        </View>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderBottomWidth: 1,
    borderBottomColor: ELAKA_COLORS.border,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: "900",
    color: ELAKA_COLORS.ink,
  },
  headerSub: {
    fontSize: 12.5,
    color: ELAKA_COLORS.muted,
    marginTop: 2,
  },
  listContent: {
    padding: 14,
    gap: 10,
    flexGrow: 1,
  },
  splitListContent: { padding: 0, paddingBottom: 14 },
  mobileList: { flex: 1 },
  workspace: { flex: 1, flexDirection: "row", gap: 14, padding: 14 },
  desktopListPane: { width: 360, flexGrow: 0 },
  tabletListPane: { width: 285, flexGrow: 0 },
  threadCard: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    gap: 12,
  },
  threadCardSelected: {
    borderColor: ELAKA_COLORS.skyBlue,
    borderWidth: 1.5,
  },
  threadMid: {
    flex: 1,
    gap: 3,
  },
  threadTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  peerName: {
    fontSize: 15,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
    flexShrink: 1,
  },
  nbLabel: {
    fontSize: 11.5,
    color: ELAKA_COLORS.muted,
  },
  lastMsg: {
    fontSize: 13.5,
    color: ELAKA_COLORS.inkSecondary,
    fontWeight: "500",
  },
  listingMeta: {
    fontSize: 11.5,
    color: ELAKA_COLORS.skyBlueDark,
    fontWeight: "700",
  },
  threadRight: {
    alignItems: "flex-end",
    gap: 6,
  },
  requestsPanel: {
    marginHorizontal: 14,
    marginTop: 12,
    padding: 12,
    gap: 9,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.skyBlueSoft,
  },
  requestsTitle: { fontSize: 14.5, fontWeight: "900", color: ELAKA_COLORS.ink },
  requestRow: { flexDirection: "row", alignItems: "center", gap: 9, paddingTop: 7, borderTopWidth: 1, borderTopColor: ELAKA_COLORS.border },
  requestMid: { flex: 1, gap: 2 },
  requestName: { fontSize: 13.5, fontWeight: "800", color: ELAKA_COLORS.ink },
  requestMeta: { fontSize: 11.5, color: ELAKA_COLORS.muted },
  requestMessage: { fontSize: 11.5, color: ELAKA_COLORS.inkSecondary },
  requestActions: { gap: 5, alignItems: "stretch" },
  acceptButton: { backgroundColor: ELAKA_COLORS.skyBlue, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7 },
  acceptText: { color: "#FFFFFF", fontSize: 11.5, fontWeight: "800", textAlign: "center" },
  declineButton: { borderWidth: 1, borderColor: ELAKA_COLORS.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  declineText: { color: ELAKA_COLORS.muted, fontSize: 11.5, fontWeight: "700", textAlign: "center" },
  miniThumb: {
    width: 44,
    height: 44,
    borderRadius: 10,
  },
  miniThumbFallback: {
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  unreadPill: {
    backgroundColor: ELAKA_COLORS.scarletRed,
    minWidth: 20,
    height: 20,
    borderRadius: 99,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  unreadText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "800",
  },
  centerBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    gap: 10,
  },
  emptyIconWrap: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyTitle: {
    fontSize: 16.5,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  emptySub: {
    fontSize: 13.5,
    color: ELAKA_COLORS.muted,
    textAlign: "center",
    lineHeight: 20,
  },
  browseBtn: {
    backgroundColor: ELAKA_COLORS.skyBlue,
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 12,
    marginTop: 4,
  },
  browseBtnText: {
    color: "#FFFFFF",
    fontWeight: "800",
    fontSize: 14,
  },
});
