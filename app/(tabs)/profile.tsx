import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { AvatarCircle, ConfirmModal, StatusBadge, TrustMeter } from "@/components/elaka-ui";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useElaka, type ElakaUserProfile } from "@/lib/elaka-context";
import { resolveAssetUrl } from "@/lib/elaka-device";
import { trpc } from "@/lib/trpc";
import { signOutFirebaseUser } from "@/lib/firebase-phone-auth";
import { ELAKA_COLORS, formatBdt, formatRelativeTime } from "@/shared/elaka";

type ActivityTab = "mine" | "saved" | "posts";

export default function ProfileScreen() {
  const router = useRouter();
  const { user, updateLocalUser, resetDeletedSession } = useElaka();
  const [activityTab, setActivityTab] = useState<ActivityTab>("mine");
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(user?.displayName ?? "");
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [searchId, setSearchId] = useState("");
  const [searchEnabled, setSearchEnabled] = useState(false);

  const myListingsQuery = trpc.elaka.listings.feed.useQuery(
    { mineOnly: true },
    { enabled: Boolean(user) && activityTab === "mine" },
  );
  const savedListingsQuery = trpc.elaka.listings.feed.useQuery(
    { savedOnly: true },
    { enabled: Boolean(user) && activityTab === "saved" },
  );
  const myPostsQuery = trpc.elaka.community.feed.useQuery(
    { mineOnly: true },
    { enabled: Boolean(user) && activityTab === "posts" },
  );

  const updateProfileMutation = trpc.elaka.auth.updateProfile.useMutation();
  const deleteAccountMutation = trpc.elaka.auth.deleteAccount.useMutation();
  const lookupUserQuery = trpc.elaka.chats.lookupUser.useQuery(
    { publicUserId: searchId.trim().toUpperCase() },
    { enabled: searchEnabled && /^ELK-\d{6}$/i.test(searchId.trim()) },
  );
  const sendRequestMutation = trpc.elaka.chats.sendRequest.useMutation({
    onSuccess: () => {
      setSearchEnabled(false);
      setSearchId("");
      Alert.alert("Request sent", "The neighbor must accept before a chat is created.");
    },
    onError: (error) => Alert.alert("Could not send request", error.message),
  });
  const blockMutation = trpc.elaka.safety.blockUser.useMutation({
    onSuccess: () => {
      setSearchEnabled(false);
      setSearchId("");
      Alert.alert("Neighbor blocked", "They can no longer appear in your feeds or contact you.");
    },
    onError: (error) => Alert.alert("Could not block neighbor", error.message),
  });
  const reportMutation = trpc.elaka.safety.submitReport.useMutation({
    onSuccess: () => Alert.alert("Report submitted", "Thanks. Your report is queued for review."),
    onError: (error) => Alert.alert("Could not submit report", error.message),
  });

  if (!user) return null;

  const handleSaveName = async () => {
    if (draftName.trim().length < 2) return;
    const updated = await updateProfileMutation.mutateAsync({
      displayName: draftName.trim(),
    });
    updateLocalUser(updated as ElakaUserProfile);
    setEditingName(false);
  };

  const handleDeleteAccount = async () => {
    await deleteAccountMutation.mutateAsync();
    setDeleteModalOpen(false);
    await signOutFirebaseUser();
    await resetDeletedSession();
    router.replace("/onboarding");
  };

  const activeListings =
    activityTab === "mine" ? (myListingsQuery.data ?? []) : (savedListingsQuery.data ?? []);

  return (
    <ScreenContainer edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Identity Header */}
        <View style={styles.profileCard}>
          <View style={styles.profileRow}>
            <AvatarCircle name={user.displayName} color={user.avatarColor} size={58} />
            <View style={{ flex: 1, gap: 4 }}>
              {editingName ? (
                <View style={styles.editNameRow}>
                  <TextInput
                    value={draftName}
                    onChangeText={setDraftName}
                    style={styles.nameInput}
                    maxLength={50}
                    autoFocus
                  />
                  <Pressable
                    onPress={handleSaveName}
                    style={({ pressed }) => [styles.saveMiniBtn, pressed && { opacity: 0.8 }]}
                  >
                    <Text style={styles.saveMiniText}>Save</Text>
                  </Pressable>
                </View>
              ) : (
                <View style={styles.nameRow}>
                  <Text style={styles.displayName}>{user.displayName}</Text>
                  <Pressable
                    onPress={() => {
                      setDraftName(user.displayName);
                      setEditingName(true);
                    }}
                    style={({ pressed }) => [pressed && { opacity: 0.7 }]}
                  >
                    <Text style={styles.editLink}>Edit</Text>
                  </Pressable>
                </View>
              )}

              <View style={styles.verifiedRow}>
                <IconSymbol name="checkmark.seal.fill" size={15} color={ELAKA_COLORS.skyBlue} />
                <Text style={styles.phoneText}>{user.maskedPhone}</Text>
              </View>
              <View style={styles.deviceBadge}>
                <IconSymbol name="phone.fill" size={12} color={ELAKA_COLORS.skyBlueDark} />
                <Text style={styles.deviceBadgeText}>
                  Verified Once on This Device · 1 Device Policy
                </Text>
              </View>
            </View>
          </View>

          {user.firstBadgeUnlocked ? (
            <View style={styles.badgeStrip}>
              <IconSymbol name="sparkles" size={16} color={ELAKA_COLORS.scarletRed} />
              <Text style={styles.badgeStripText}>
                পাড়ার সাথী · Neighbor Voice Badge Unlocked
              </Text>
            </View>
          ) : null}

          <View style={styles.publicIdBox}>
            <View style={{ flex: 1 }}>
              <Text style={styles.publicIdLabel}>Your Elaka ID · আপনার এলাকা আইডি</Text>
              <Text style={styles.publicIdValue}>{user.publicUserId}</Text>
            </View>
            <Text style={styles.publicIdHint}>Share this ID, not your phone number</Text>
          </View>
        </View>

        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Find a Neighbor by Elaka ID</Text>
          <Text style={styles.searchHint}>Search an exact ID such as ELK-004821. Phone numbers stay private.</Text>
          <View style={styles.searchRow}>
            <TextInput
              value={searchId}
              onChangeText={(value) => {
                setSearchId(value.toUpperCase());
                setSearchEnabled(false);
              }}
              placeholder="ELK-000000"
              autoCapitalize="characters"
              maxLength={10}
              style={styles.idInput}
            />
            <Pressable
              onPress={() => setSearchEnabled(true)}
              disabled={!/^ELK-\d{6}$/i.test(searchId.trim()) || lookupUserQuery.isFetching}
              style={({ pressed }) => [styles.searchButton, pressed && { opacity: 0.8 }]}
            >
              <Text style={styles.searchButtonText}>Search</Text>
            </Pressable>
          </View>
          {searchEnabled && lookupUserQuery.isFetching ? <ActivityIndicator color={ELAKA_COLORS.skyBlue} /> : null}
          {searchEnabled && lookupUserQuery.data ? (
            <View style={styles.resultCard}>
              <AvatarCircle name={lookupUserQuery.data.displayName} color={lookupUserQuery.data.avatarColor} size={44} />
              <View style={{ flex: 1 }}>
                <Text style={styles.resultName}>{lookupUserQuery.data.displayName}</Text>
                <Text style={styles.resultMeta}>{lookupUserQuery.data.publicUserId} · Verified neighbor</Text>
              </View>
              <View style={styles.resultActions}>
                <Pressable
                  onPress={() => sendRequestMutation.mutate({ recipientPublicUserId: lookupUserQuery.data!.publicUserId })}
                  disabled={sendRequestMutation.isPending || blockMutation.isPending}
                  style={({ pressed }) => [styles.requestButton, pressed && { opacity: 0.8 }]}
                >
                  <Text style={styles.requestButtonText}>{sendRequestMutation.isPending ? "Sending…" : "Request chat"}</Text>
                </Pressable>
                <Pressable
                  onPress={() => Alert.alert("Block this neighbor?", "They will be hidden from your feeds and chat will be unavailable.", [
                    { text: "Cancel", style: "cancel" },
                    { text: "Block", style: "destructive", onPress: () => blockMutation.mutate({ userId: lookupUserQuery.data!.id }) },
                  ])}
                  disabled={blockMutation.isPending}
                  style={({ pressed }) => [styles.safetyLink, pressed && { opacity: 0.7 }]}
                >
                  <Text style={styles.safetyLinkText}>Block</Text>
                </Pressable>
                <Pressable
                  onPress={() => Alert.alert("Report this neighbor", "Choose the report reason.", [
                    { text: "Cancel", style: "cancel" },
                    { text: "Harassment", onPress: () => reportMutation.mutate({ targetType: "user", targetId: lookupUserQuery.data!.id, reason: "harassment" }) },
                    { text: "Spam or fraud", onPress: () => reportMutation.mutate({ targetType: "user", targetId: lookupUserQuery.data!.id, reason: "spam_or_fraud" }) },
                  ])}
                  disabled={reportMutation.isPending}
                  style={({ pressed }) => [styles.safetyLink, pressed && { opacity: 0.7 }]}
                >
                  <Text style={styles.safetyLinkText}>Report</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
          {searchEnabled && !lookupUserQuery.isFetching && !lookupUserQuery.data ? (
            <Text style={styles.emptyActivity}>No user found for that Elaka ID.</Text>
          ) : null}
        </View>

        {/* Elaka Trust Meter */}
        <TrustMeter tenths={user.trustScoreTenths} />

        {/* Connected 2 Nearby Neighborhoods */}
        <View style={styles.sectionCard}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Connected Neighborhoods (Max 2)</Text>
            <Pressable
              onPress={() => router.push("/neighborhoods")}
              style={({ pressed }) => [pressed && { opacity: 0.7 }]}
            >
              <Text style={styles.manageLink}>Manage →</Text>
            </Pressable>
          </View>
          <View style={styles.nbGrid}>
            <View style={[styles.nbBox, { borderColor: ELAKA_COLORS.skyBlue }]}>
              <Text style={styles.nbSlotLabel}>Primary · মূল এলাকা</Text>
              <Text style={styles.nbBoxName}>{user.primaryNeighborhood?.nameEn ?? "Dhaka"}</Text>
              <Text style={styles.nbBoxBn}>{user.primaryNeighborhood?.nameBn ?? ""}</Text>
            </View>
            <Pressable
              onPress={() => router.push("/neighborhoods")}
              style={({ pressed }) => [
                styles.nbBox,
                user.secondaryNeighborhood
                  ? { borderColor: ELAKA_COLORS.scarletRed }
                  : { borderStyle: "dashed" },
                pressed && { opacity: 0.8 },
              ]}
            >
              <Text style={styles.nbSlotLabel}>Nearby · পাশের এলাকা</Text>
              <Text style={styles.nbBoxName}>
                {user.secondaryNeighborhood?.nameEn ?? "+ Add Nearby"}
              </Text>
              <Text style={styles.nbBoxBn}>
                {user.secondaryNeighborhood?.nameBn ?? "Within 8 km"}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Activity Tabs */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>My Activity · আমার কার্যক্রম</Text>
          <View style={styles.tabRow}>
            {(
              [
                { id: "mine", label: "My Listings" },
                { id: "saved", label: "Saved Items" },
                { id: "posts", label: "Community Posts" },
              ] as { id: ActivityTab; label: string }[]
            ).map((t) => {
              const active = activityTab === t.id;
              return (
                <Pressable
                  key={t.id}
                  onPress={() => setActivityTab(t.id)}
                  style={({ pressed }) => [
                    styles.segTab,
                    active && styles.segTabActive,
                    pressed && { opacity: 0.8 },
                  ]}
                >
                  <Text style={[styles.segTabText, active && styles.segTabTextActive]}>
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {activityTab === "posts" ? (
            myPostsQuery.isLoading ? (
              <ActivityIndicator color={ELAKA_COLORS.skyBlue} style={{ marginVertical: 14 }} />
            ) : (myPostsQuery.data ?? []).length === 0 ? (
              <Text style={styles.emptyActivity}>No community posts yet.</Text>
            ) : (
              (myPostsQuery.data ?? []).map((p) => (
                <Pressable
                  key={p.id}
                  onPress={() =>
                    router.push({ pathname: "/post/[id]", params: { id: String(p.id) } })
                  }
                  style={styles.activityRow}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={styles.activityTitle} numberOfLines={1}>
                      {p.title}
                    </Text>
                    <Text style={styles.activityMeta}>
                      {p.neighborhoodNameEn} · {p.likesCount} likes · {p.commentsCount} comments
                    </Text>
                  </View>
                  <IconSymbol name="chevron.right" size={18} color={ELAKA_COLORS.muted} />
                </Pressable>
              ))
            )
          ) : myListingsQuery.isLoading || savedListingsQuery.isLoading ? (
            <ActivityIndicator color={ELAKA_COLORS.skyBlue} style={{ marginVertical: 14 }} />
          ) : activeListings.length === 0 ? (
            <Text style={styles.emptyActivity}>
              {activityTab === "mine"
                ? "You haven't posted any items yet."
                : "No saved items yet. Tap the heart on any item!"}
            </Text>
          ) : (
            activeListings.map((item) => {
              const img = resolveAssetUrl(item.imageUrl);
              return (
                <Pressable
                  key={item.id}
                  onPress={() =>
                    router.push({ pathname: "/listing/[id]", params: { id: String(item.id) } })
                  }
                  style={styles.activityRow}
                >
                  {img ? (
                    <Image source={{ uri: img }} style={styles.actThumb} contentFit="cover" />
                  ) : (
                    <View style={[styles.actThumb, styles.actThumbFallback]}>
                      <IconSymbol name="photo" size={16} color={ELAKA_COLORS.skyBlue} />
                    </View>
                  )}
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.activityTitle} numberOfLines={1}>
                      {item.title}
                    </Text>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Text style={styles.actPrice}>
                        {formatBdt(item.priceBdt, item.isFree)}
                      </Text>
                      <StatusBadge status={item.status} isFree={item.isFree} />
                    </View>
                    <Text style={styles.activityMeta}>
                      {item.neighborhoodNameEn} · {formatRelativeTime(item.createdAt)}
                    </Text>
                  </View>
                  <IconSymbol name="chevron.right" size={18} color={ELAKA_COLORS.muted} />
                </Pressable>
              );
            })
          )}
        </View>

        {/* Policies & Google Play Data Safety Account Controls */}
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Safety, Legal & Account</Text>

          <Pressable
            onPress={() => router.push("/legal")}
            style={({ pressed }) => [styles.menuRow, pressed && { opacity: 0.75 }]}
          >
            <IconSymbol name="doc.text.fill" size={20} color={ELAKA_COLORS.skyBlue} />
            <Text style={styles.menuText}>Privacy Policy, Terms & Meetup Safety</Text>
            <IconSymbol name="chevron.right" size={18} color={ELAKA_COLORS.muted} />
          </Pressable>

          <Pressable
            onPress={() => setDeleteModalOpen(true)}
            style={({ pressed }) => [
              styles.menuRow,
              { borderBottomWidth: 0 },
              pressed && { opacity: 0.75 },
            ]}
          >
            <IconSymbol name="trash" size={20} color={ELAKA_COLORS.scarletRed} />
            <Text style={[styles.menuText, { color: ELAKA_COLORS.scarletRed }]}>
              Delete Account & Unbind This Device
            </Text>
            <IconSymbol name="chevron.right" size={18} color={ELAKA_COLORS.scarletRed} />
          </Pressable>
        </View>
      </ScrollView>

      <ConfirmModal
        visible={deleteModalOpen}
        title="Delete Elaka Account?"
        message="This permanently removes your profile, listings, saved items, community posts, and chats, and releases your phone number binding from this device."
        confirmLabel="Delete Account"
        destructive
        loading={deleteAccountMutation.isPending}
        onCancel={() => setDeleteModalOpen(false)}
        onConfirm={handleDeleteAccount}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    padding: 16,
    gap: 14,
    paddingBottom: 40,
  },
  profileCard: {
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    gap: 12,
  },
  profileRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  displayName: {
    fontSize: 19,
    fontWeight: "900",
    color: ELAKA_COLORS.ink,
  },
  editLink: {
    fontSize: 13,
    fontWeight: "700",
    color: ELAKA_COLORS.skyBlueDark,
  },
  editNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  nameInput: {
    flex: 1,
    height: 38,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.skyBlue,
    borderRadius: 10,
    paddingHorizontal: 10,
    fontSize: 14,
    color: ELAKA_COLORS.ink,
  },
  saveMiniBtn: {
    backgroundColor: ELAKA_COLORS.skyBlue,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 9,
  },
  saveMiniText: {
    color: "#FFFFFF",
    fontSize: 12.5,
    fontWeight: "800",
  },
  verifiedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  phoneText: {
    fontSize: 13.5,
    fontWeight: "700",
    color: ELAKA_COLORS.inkSecondary,
  },
  deviceBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    alignSelf: "flex-start",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  deviceBadgeText: {
    fontSize: 11,
    fontWeight: "700",
    color: ELAKA_COLORS.skyBlueDark,
  },
  publicIdBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: ELAKA_COLORS.cloudWhite,
    borderRadius: 12,
    padding: 11,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.skyBlueSoft,
  },
  publicIdLabel: { fontSize: 11, fontWeight: "700", color: ELAKA_COLORS.muted },
  publicIdValue: { fontSize: 18, fontWeight: "900", color: ELAKA_COLORS.skyBlueDark, letterSpacing: 1 },
  publicIdHint: { flex: 1, fontSize: 10.5, color: ELAKA_COLORS.muted, textAlign: "right" },
  searchHint: { fontSize: 12.5, color: ELAKA_COLORS.muted, lineHeight: 18 },
  searchRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  idInput: { flex: 1, height: 44, borderWidth: 1, borderColor: ELAKA_COLORS.border, borderRadius: 10, paddingHorizontal: 12, fontSize: 15, fontWeight: "700", color: ELAKA_COLORS.ink },
  searchButton: { height: 44, paddingHorizontal: 15, borderRadius: 10, alignItems: "center", justifyContent: "center", backgroundColor: ELAKA_COLORS.skyBlue },
  searchButtonText: { color: "#FFFFFF", fontWeight: "800", fontSize: 13 },
  resultCard: { flexDirection: "row", alignItems: "center", gap: 10, padding: 10, borderRadius: 12, backgroundColor: ELAKA_COLORS.cloudWhite, borderWidth: 1, borderColor: ELAKA_COLORS.border },
  resultName: { fontSize: 14.5, fontWeight: "800", color: ELAKA_COLORS.ink },
  resultMeta: { fontSize: 11.5, color: ELAKA_COLORS.muted, marginTop: 2 },
  resultActions: { alignItems: "flex-end", gap: 5 },
  requestButton: { backgroundColor: ELAKA_COLORS.skyBlue, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 9 },
  requestButtonText: { color: "#FFFFFF", fontSize: 11.5, fontWeight: "800" },
  safetyLink: { paddingHorizontal: 4, paddingVertical: 2 },
  safetyLinkText: { color: ELAKA_COLORS.scarletRedDark, fontSize: 11, fontWeight: "800" },
  badgeStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: ELAKA_COLORS.scarletRedSoft,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  badgeStripText: {
    fontSize: 12.5,
    fontWeight: "800",
    color: ELAKA_COLORS.scarletRedDark,
  },
  sectionCard: {
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 16,
    padding: 15,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    gap: 10,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitle: {
    fontSize: 15.5,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  manageLink: {
    fontSize: 13,
    fontWeight: "800",
    color: ELAKA_COLORS.skyBlue,
  },
  nbGrid: {
    flexDirection: "row",
    gap: 10,
  },
  nbBox: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: ELAKA_COLORS.border,
    borderRadius: 12,
    padding: 12,
    backgroundColor: ELAKA_COLORS.cloudWhite,
    gap: 2,
  },
  nbSlotLabel: {
    fontSize: 10.5,
    fontWeight: "700",
    color: ELAKA_COLORS.muted,
  },
  nbBoxName: {
    fontSize: 14.5,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
    marginTop: 2,
  },
  nbBoxBn: {
    fontSize: 12,
    color: ELAKA_COLORS.skyBlueDark,
    fontWeight: "600",
  },
  tabRow: {
    flexDirection: "row",
    gap: 6,
  },
  segTab: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: ELAKA_COLORS.cloudWhite,
    alignItems: "center",
  },
  segTabActive: {
    backgroundColor: ELAKA_COLORS.skyBlue,
  },
  segTabText: {
    fontSize: 12,
    fontWeight: "700",
    color: ELAKA_COLORS.inkSecondary,
  },
  segTabTextActive: {
    color: "#FFFFFF",
  },
  emptyActivity: {
    fontSize: 13,
    color: ELAKA_COLORS.muted,
    textAlign: "center",
    paddingVertical: 14,
  },
  activityRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: ELAKA_COLORS.border,
  },
  actThumb: {
    width: 48,
    height: 48,
    borderRadius: 10,
  },
  actThumbFallback: {
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    alignItems: "center",
    justifyContent: "center",
  },
  activityTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: ELAKA_COLORS.ink,
  },
  actPrice: {
    fontSize: 13.5,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  activityMeta: {
    fontSize: 11.5,
    color: ELAKA_COLORS.muted,
  },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: ELAKA_COLORS.border,
  },
  menuText: {
    flex: 1,
    fontSize: 14,
    fontWeight: "700",
    color: ELAKA_COLORS.inkSecondary,
  },
});
