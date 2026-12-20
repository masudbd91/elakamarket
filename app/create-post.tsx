import React, { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useElaka } from "@/lib/elaka-context";
import { trpc } from "@/lib/trpc";
import { COMMUNITY_TOPICS, ELAKA_COLORS } from "@/shared/elaka";

export default function CreateCommunityPostScreen() {
  const router = useRouter();
  const { user, refreshSession } = useElaka();

  const [topic, setTopic] = useState("news");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [neighborhoodId, setNeighborhoodId] = useState<number>(
    user?.primaryNeighborhoodId ?? 1,
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const utils = trpc.useUtils();
  const createMutation = trpc.elaka.community.create.useMutation({
    onSuccess: (res) => {
      void utils.elaka.community.feed.invalidate();
      if (res.unlockedFirstBadge) {
        void refreshSession();
      }
      router.replace({ pathname: "/post/[id]", params: { id: String(res.id) } });
    },
  });

  if (!user) return null;

  const connectedAreas = [
    user.primaryNeighborhood,
    user.secondaryNeighborhood,
  ].filter(Boolean);

  const handlePublish = async () => {
    setErrorMsg(null);
    if (title.trim().length < 3) {
      setErrorMsg("Enter a headline (at least 3 characters).");
      return;
    }
    if (body.trim().length < 6) {
      setErrorMsg("Write a few details for your neighbors.");
      return;
    }
    try {
      await createMutation.mutateAsync({
        topic,
        title: title.trim(),
        body: body.trim(),
        neighborhoodId,
      });
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to publish post.");
    }
  };

  return (
    <ScreenContainer edges={["top", "bottom", "left", "right"]}>
      <View style={styles.topBar}>
        <Pressable onPress={() => router.back()} style={{ padding: 4 }}>
          <IconSymbol name="xmark" size={22} color={ELAKA_COLORS.ink} />
        </Pressable>
        <Text style={styles.headerTitle}>New Elaka Story · নতুন পোস্ট</Text>
        <View style={{ width: 30 }} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          {errorMsg ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          <Text style={styles.label}>Topic · বিষয়</Text>
          <View style={styles.wrapRow}>
            {COMMUNITY_TOPICS.filter((t) => t.id !== "all").map((t) => {
              const active = topic === t.id;
              return (
                <Pressable
                  key={t.id}
                  onPress={() => setTopic(t.id)}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && { color: "#FFFFFF" }]}>
                    {t.label} · {t.bn}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.label}>Neighborhood · এলাকা</Text>
          <View style={styles.wrapRow}>
            {connectedAreas.map((nb) => {
              if (!nb) return null;
              const active = neighborhoodId === nb.id;
              return (
                <Pressable
                  key={nb.id}
                  onPress={() => setNeighborhoodId(nb.id)}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && { color: "#FFFFFF" }]}>
                    {nb.nameEn} · {nb.nameBn}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.label}>Headline · শিরোনাম</Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="e.g. Best electrician near Dhanmondi 15?"
            placeholderTextColor={ELAKA_COLORS.muted}
            style={styles.input}
            maxLength={140}
          />

          <Text style={styles.label}>Details · বিস্তারিত</Text>
          <TextInput
            value={body}
            onChangeText={setBody}
            placeholder="Share helpful neighborhood updates, questions, lost & found details, or local tuition info..."
            placeholderTextColor={ELAKA_COLORS.muted}
            multiline
            style={[styles.input, { height: 150, textAlignVertical: "top", paddingTop: 12 }]}
          />

          <Pressable
            onPress={handlePublish}
            disabled={createMutation.isPending}
            style={({ pressed }) => [styles.publishBtn, pressed && { opacity: 0.85 }]}
          >
            {createMutation.isPending ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.publishBtnText}>Publish to Neighbors · পোস্ট করুন</Text>
            )}
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderBottomWidth: 1,
    borderBottomColor: ELAKA_COLORS.border,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  scrollContent: {
    padding: 16,
    gap: 10,
  },
  errorBox: {
    backgroundColor: ELAKA_COLORS.scarletRedSoft,
    padding: 12,
    borderRadius: 12,
  },
  errorText: {
    color: ELAKA_COLORS.scarletRedDark,
    fontSize: 13,
    fontWeight: "700",
  },
  label: {
    fontSize: 13,
    fontWeight: "800",
    color: ELAKA_COLORS.inkSecondary,
    marginTop: 6,
  },
  wrapRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    backgroundColor: ELAKA_COLORS.cardWhite,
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
  input: {
    height: 48,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 15,
    color: ELAKA_COLORS.ink,
    backgroundColor: ELAKA_COLORS.cardWhite,
  },
  publishBtn: {
    height: 52,
    borderRadius: 14,
    backgroundColor: ELAKA_COLORS.skyBlue,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 14,
  },
  publishBtnText: {
    color: "#FFFFFF",
    fontSize: 15.5,
    fontWeight: "800",
  },
});
