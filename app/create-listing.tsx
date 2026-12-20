import React, { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useElaka } from "@/lib/elaka-context";
import { resolveAssetUrl } from "@/lib/elaka-device";
import { trpc } from "@/lib/trpc";
import {
  ELAKA_COLORS,
  LISTING_CATEGORIES,
  LISTING_CONDITIONS,
} from "@/shared/elaka";

export default function CreateListingScreen() {
  const router = useRouter();
  const { user } = useElaka();

  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("electronics");
  const [priceText, setPriceText] = useState("");
  const [isFree, setIsFree] = useState(false);
  const [isNegotiable, setIsNegotiable] = useState(true);
  const [condition, setCondition] = useState<"like_new" | "good" | "fair">("good");
  const [neighborhoodId, setNeighborhoodId] = useState<number>(
    user?.primaryNeighborhoodId ?? 1,
  );
  const [meetupLandmark, setMeetupLandmark] = useState(
    user?.primaryNeighborhood?.landmark ?? "",
  );
  const [description, setDescription] = useState("");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const utils = trpc.useUtils();
  const uploadMutation = trpc.elaka.media.uploadImage.useMutation();
  const createMutation = trpc.elaka.listings.create.useMutation({
    onSuccess: (res) => {
      void utils.elaka.listings.feed.invalidate();
      router.replace({ pathname: "/listing/[id]", params: { id: String(res.id) } });
    },
  });

  if (!user) return null;

  const connectedAreas = [
    user.primaryNeighborhood,
    user.secondaryNeighborhood,
  ].filter(Boolean);

  const handlePickWebImage = () => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/jpeg,image/png,image/webp";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) {
        setErrorMsg("Please select an image under 5 MB.");
        return;
      }
      setUploading(true);
      setErrorMsg(null);
      try {
        const reader = new FileReader();
        reader.onload = async () => {
          try {
            const base64Data = String(reader.result ?? "");
            const contentType =
              file.type === "image/png"
                ? "image/png"
                : file.type === "image/webp"
                  ? "image/webp"
                  : "image/jpeg";
            const uploaded = await uploadMutation.mutateAsync({
              base64Data,
              contentType,
              fileName: file.name,
            });
            setImageUrl(uploaded.url);
          } catch (err: any) {
            setErrorMsg(err?.message || "Image upload failed.");
          } finally {
            setUploading(false);
          }
        };
        reader.readAsDataURL(file);
      } catch {
        setUploading(false);
        setErrorMsg("Could not read selected file.");
      }
    };
    input.click();
  };

  const handlePublish = async () => {
    setErrorMsg(null);
    if (title.trim().length < 3) {
      setErrorMsg("Please enter a clear title (at least 3 characters).");
      return;
    }
    const priceNum = isFree ? 0 : Number(priceText.replace(/[^\d]/g, ""));
    if (!isFree && (!Number.isFinite(priceNum) || priceNum <= 0)) {
      setErrorMsg("Enter a price in BDT (৳) or turn on Free Giveaway.");
      return;
    }
    if (description.trim().length < 8) {
      setErrorMsg("Add a short description (at least 8 characters) about condition & usage.");
      return;
    }
    if (meetupLandmark.trim().length < 2) {
      setErrorMsg("Enter a nearby public meetup landmark.");
      return;
    }

    try {
      await createMutation.mutateAsync({
        title: title.trim(),
        description: description.trim(),
        category: isFree ? "free" : category,
        priceBdt: priceNum,
        isFree,
        isNegotiable: isFree ? false : isNegotiable,
        condition,
        neighborhoodId,
        meetupLandmark: meetupLandmark.trim(),
        imageUrl,
      });
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to publish listing.");
    }
  };

  const resolvedPreview = resolveAssetUrl(imageUrl);

  return (
    <ScreenContainer edges={["top", "bottom", "left", "right"]}>
      <View style={styles.topBar}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <IconSymbol name="xmark" size={22} color={ELAKA_COLORS.ink} />
        </Pressable>
        <Text style={styles.headerTitle}>Post Item · বিজ্ঞাপন দিন</Text>
        <View style={{ width: 32 }} />
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {errorMsg ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          {/* Photo Picker / Preview */}
          <View style={styles.photoRow}>
            <Pressable
              onPress={handlePickWebImage}
              style={({ pressed }) => [styles.photoPicker, pressed && { opacity: 0.8 }]}
            >
              {uploading ? (
                <ActivityIndicator color={ELAKA_COLORS.skyBlue} />
              ) : (
                <>
                  <IconSymbol name="photo" size={24} color={ELAKA_COLORS.skyBlue} />
                  <Text style={styles.photoPickerText}>
                    {Platform.OS === "web" ? "Upload Photo" : "Add Photo"}
                  </Text>
                </>
              )}
            </Pressable>

            {resolvedPreview ? (
              <View style={styles.previewWrap}>
                <Image source={{ uri: resolvedPreview }} style={styles.previewImg} contentFit="cover" />
                <Pressable onPress={() => setImageUrl(null)} style={styles.removePhotoBtn}>
                  <IconSymbol name="xmark" size={14} color="#FFFFFF" />
                </Pressable>
              </View>
            ) : (
              <View style={styles.photoHintBox}>
                <Text style={styles.photoHintText}>
                  Bright daytime photos sell 3× faster in your Elaka!
                </Text>
              </View>
            )}
          </View>

          <Text style={styles.label}>Title · পণ্যের নাম</Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="e.g. Walton 16-inch Rechargeable Fan"
            placeholderTextColor={ELAKA_COLORS.muted}
            style={styles.input}
            maxLength={140}
          />

          <Text style={styles.label}>Category · ক্যাটাগরি</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {LISTING_CATEGORIES.filter((c) => c.id !== "all").map((c) => {
              const active = (isFree ? "free" : category) === c.id;
              return (
                <Pressable
                  key={c.id}
                  onPress={() => {
                    if (c.id === "free") {
                      setIsFree(true);
                    } else {
                      setIsFree(false);
                      setCategory(c.id);
                    }
                  }}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && { color: "#FFFFFF" }]}>
                    {c.label} · {c.bn}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {/* Price + Free Toggle */}
          <View style={styles.switchRow}>
            <View>
              <Text style={styles.labelNoTop}>Free Giveaway · ফ্রি শেয়ার</Text>
              <Text style={styles.subHint}>Give away free to a neighbor</Text>
            </View>
            <Switch
              value={isFree}
              onValueChange={setIsFree}
              trackColor={{ false: ELAKA_COLORS.border, true: ELAKA_COLORS.scarletRed }}
            />
          </View>

          {!isFree ? (
            <>
              <Text style={styles.label}>Price in BDT (৳)</Text>
              <TextInput
                value={priceText}
                onChangeText={(t) => setPriceText(t.replace(/[^\d]/g, ""))}
                placeholder="e.g. 4500"
                placeholderTextColor={ELAKA_COLORS.muted}
                keyboardType="number-pad"
                style={styles.input}
              />

              <View style={styles.switchRow}>
                <Text style={styles.labelNoTop}>Price Negotiable · আলোচনা সাপেক্ষে</Text>
                <Switch
                  value={isNegotiable}
                  onValueChange={setIsNegotiable}
                  trackColor={{ false: ELAKA_COLORS.border, true: ELAKA_COLORS.skyBlue }}
                />
              </View>
            </>
          ) : null}

          {/* Condition */}
          <Text style={styles.label}>Condition · অবস্থা</Text>
          <View style={styles.row3}>
            {LISTING_CONDITIONS.map((c) => {
              const active = condition === c.id;
              return (
                <Pressable
                  key={c.id}
                  onPress={() => setCondition(c.id)}
                  style={[styles.condBtn, active && styles.condBtnActive]}
                >
                  <Text style={[styles.condText, active && { color: "#FFFFFF" }]}>{c.label}</Text>
                </Pressable>
              );
            })}
          </View>

          {/* Verified Neighborhood Picker */}
          <Text style={styles.label}>Post in Neighborhood · এলাকা</Text>
          <View style={styles.row3}>
            {connectedAreas.map((nb) => {
              if (!nb) return null;
              const active = neighborhoodId === nb.id;
              return (
                <Pressable
                  key={nb.id}
                  onPress={() => {
                    setNeighborhoodId(nb.id);
                    if (!meetupLandmark) setMeetupLandmark(nb.landmark);
                  }}
                  style={[styles.condBtn, active && styles.condBtnActive]}
                >
                  <Text style={[styles.condText, active && { color: "#FFFFFF" }]}>
                    {nb.nameEn}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.label}>Meetup Landmark · দেখা করার জায়গা</Text>
          <TextInput
            value={meetupLandmark}
            onChangeText={setMeetupLandmark}
            placeholder="e.g. Dhanmondi 27 Meena Bazar Front"
            placeholderTextColor={ELAKA_COLORS.muted}
            style={styles.input}
          />

          <Text style={styles.label}>Description · বিস্তারিত</Text>
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="How long have you used it? Any scratches, warranty, or accessories included?"
            placeholderTextColor={ELAKA_COLORS.muted}
            multiline
            style={[styles.input, { height: 110, textAlignVertical: "top", paddingTop: 12 }]}
          />

          <Pressable
            onPress={handlePublish}
            disabled={createMutation.isPending}
            style={({ pressed }) => [styles.publishBtn, pressed && { opacity: 0.85 }]}
          >
            {createMutation.isPending ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.publishBtnText}>Publish to My Elaka · পোস্ট করুন</Text>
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
  backBtn: {
    padding: 4,
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  scrollContent: {
    padding: 16,
    gap: 10,
    paddingBottom: 40,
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
  photoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  photoPicker: {
    width: 92,
    height: 92,
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: "dashed",
    borderColor: ELAKA_COLORS.skyBlue,
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  photoPickerText: {
    fontSize: 11.5,
    fontWeight: "800",
    color: ELAKA_COLORS.skyBlueDark,
  },
  previewWrap: {
    position: "relative",
    width: 92,
    height: 92,
    borderRadius: 14,
    overflow: "hidden",
  },
  previewImg: {
    width: "100%",
    height: "100%",
  },
  removePhotoBtn: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "rgba(15,23,42,0.7)",
    alignItems: "center",
    justifyContent: "center",
  },
  photoHintBox: {
    flex: 1,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
  },
  photoHintText: {
    fontSize: 12.5,
    lineHeight: 18,
    color: ELAKA_COLORS.muted,
  },
  label: {
    fontSize: 13,
    fontWeight: "800",
    color: ELAKA_COLORS.inkSecondary,
    marginTop: 6,
  },
  labelNoTop: {
    fontSize: 13.5,
    fontWeight: "700",
    color: ELAKA_COLORS.ink,
  },
  subHint: {
    fontSize: 11.5,
    color: ELAKA_COLORS.muted,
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
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginTop: 4,
  },
  row3: {
    flexDirection: "row",
    gap: 8,
  },
  condBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    backgroundColor: ELAKA_COLORS.cardWhite,
    alignItems: "center",
  },
  condBtnActive: {
    backgroundColor: ELAKA_COLORS.skyBlue,
    borderColor: ELAKA_COLORS.skyBlue,
  },
  condText: {
    fontSize: 13,
    fontWeight: "700",
    color: ELAKA_COLORS.inkSecondary,
  },
  publishBtn: {
    height: 52,
    borderRadius: 14,
    backgroundColor: ELAKA_COLORS.scarletRed,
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
