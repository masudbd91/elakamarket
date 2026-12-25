import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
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
import { useElaka, type ElakaUserProfile } from "@/lib/elaka-context";
import { trpc } from "@/lib/trpc";
import {
  ELAKA_COLORS,
  formatDistance,
  MAX_SECONDARY_NEIGHBORHOOD_KM,
} from "@/shared/elaka";

export default function ManageNeighborhoodsScreen() {
  const router = useRouter();
  const {
    user,
    updateLocalUser,
    liveCoords,
    isLocating,
    locationError,
    requestLiveLocation,
  } = useElaka();
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);
  const utils = trpc.useUtils();

  const [primaryId, setPrimaryId] = useState<number>(user?.primaryNeighborhoodId ?? 1);
  const [secondaryId, setSecondaryId] = useState<number | null>(
    user?.secondaryNeighborhoodId ?? null,
  );
  const [activeScope, setActiveScope] = useState<"primary" | "secondary" | "both">(
    user?.activeScope ?? "both",
  );
  const [pickingPrimary, setPickingPrimary] = useState(false);
  const [search, setSearch] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const allQuery = trpc.elaka.neighborhoods.list.useQuery({ search });
  const nearbyQuery = trpc.elaka.neighborhoods.nearbyOptions.useQuery(
    { primaryNeighborhoodId: primaryId },
    { enabled: Boolean(primaryId) },
  );
  const saveMutation = trpc.elaka.neighborhoods.update.useMutation();

  const allNbs = allQuery.data ?? [];
  const primaryNb = useMemo(
    () => allNbs.find((n) => n.id === primaryId) ?? user?.primaryNeighborhood ?? null,
    [allNbs, primaryId, user?.primaryNeighborhood],
  );
  const secondaryNb = useMemo(
    () =>
      secondaryId
        ? (nearbyQuery.data ?? []).find((n) => n.id === secondaryId) ??
          user?.secondaryNeighborhood ??
          null
        : null,
    [nearbyQuery.data, secondaryId, user?.secondaryNeighborhood],
  );

  if (!user) return null;

  const handleDetectGps = async () => {
    setErrorMsg(null);
    setGpsNotice(null);
    const coords = await requestLiveLocation();
    if (!coords) {
      setErrorMsg(
        locationError ||
          "Location permission is needed to detect your current neighborhood automatically.",
      );
      return;
    }
    try {
      const res = await utils.elaka.neighborhoods.nearest.fetch({
        lat: coords.lat,
        lng: coords.lng,
      });
      if (res.nearest) {
        setPrimaryId(res.nearest.id);
        const nextSecondary = res.within8km[0]?.id ?? null;
        setSecondaryId(nextSecondary);
        setActiveScope(nextSecondary ? "both" : "primary");
        setPickingPrimary(false);
        setGpsNotice(
          `Live GPS: ${res.detectedAreaLabel} → Matched ${res.nearest.nameEn}${
            res.within8km[0] ? ` + ${res.within8km[0].nameEn}` : ""
          }`,
        );
      }
    } catch {
      setGpsNotice(`GPS updated (${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)})`);
    }
  };

  const handleSave = async () => {
    setErrorMsg(null);
    try {
      const updated = await saveMutation.mutateAsync({
        primaryNeighborhoodId: primaryId,
        secondaryNeighborhoodId: secondaryId,
        activeScope: secondaryId ? activeScope : "primary",
      });
      updateLocalUser(updated as ElakaUserProfile);
      router.back();
    } catch (err: any) {
      setErrorMsg(err?.message || "Could not update neighborhoods.");
    }
  };

  return (
    <ScreenContainer edges={["top", "bottom", "left", "right"]}>
      <View style={styles.topBar}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <IconSymbol name="chevron.left" size={24} color={ELAKA_COLORS.ink} />
          <Text style={styles.backText}>Back</Text>
        </Pressable>
        <Text style={styles.headerTitle}>My 2 Neighborhoods</Text>
        <View style={{ width: 52 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.ruleBanner}>
          <IconSymbol name="mappin.and.ellipse" size={18} color={ELAKA_COLORS.skyBlue} />
          <Text style={styles.ruleText}>
            Connect your primary neighborhood plus up to 1 nearby neighborhood within{" "}
            {MAX_SECONDARY_NEIGHBORHOOD_KM} km so deals stay truly local.
          </Text>
        </View>

        <Pressable
          onPress={handleDetectGps}
          disabled={isLocating}
          style={({ pressed }) => [styles.gpsBtn, pressed && { opacity: 0.85 }]}
        >
          {isLocating ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <IconSymbol name="location.fill" size={18} color="#FFFFFF" />
          )}
          <Text style={styles.gpsBtnText}>
            {isLocating
              ? "Detecting Live GPS..."
              : liveCoords
                ? "Update From My Current GPS Location"
                : "Detect My Current Location (GPS)"}
          </Text>
        </Pressable>

        {gpsNotice ? (
          <View style={styles.gpsSuccessBox}>
            <IconSymbol name="checkmark.seal.fill" size={16} color="#16A34A" />
            <Text style={styles.gpsSuccessText}>{gpsNotice}</Text>
          </View>
        ) : null}

        {errorMsg ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}

        {/* Active 2 Slots */}
        <View style={styles.slotsRow}>
          <Pressable
            onPress={() => setPickingPrimary((v) => !v)}
            style={({ pressed }) => [
              styles.slotCard,
              { borderColor: ELAKA_COLORS.skyBlue },
              pressed && { opacity: 0.85 },
            ]}
          >
            <Text style={styles.slotBadge}>1. Primary · মূল এলাকা</Text>
            <Text style={styles.slotName}>{primaryNb?.nameEn ?? "Select"}</Text>
            <Text style={styles.slotBn}>{primaryNb?.nameBn ?? ""}</Text>
            <Text style={styles.slotAction}>
              {pickingPrimary ? "Choosing below..." : "Tap to change"}
            </Text>
          </Pressable>

          <View
            style={[
              styles.slotCard,
              secondaryNb
                ? { borderColor: ELAKA_COLORS.scarletRed }
                : { borderStyle: "dashed" },
            ]}
          >
            <Text style={styles.slotBadge}>2. Nearby · পাশের এলাকা</Text>
            <Text style={styles.slotName}>{secondaryNb?.nameEn ?? "Not Connected"}</Text>
            <Text style={styles.slotBn}>{secondaryNb?.nameBn ?? "Pick within 8 km"}</Text>
            {secondaryId ? (
              <Pressable onPress={() => setSecondaryId(null)}>
                <Text style={[styles.slotAction, { color: ELAKA_COLORS.scarletRed }]}>Remove</Text>
              </Pressable>
            ) : (
              <Text style={styles.slotAction}>Optional</Text>
            )}
          </View>
        </View>

        {/* Active Feed Scope */}
        {secondaryId ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Feed Scope · কোন এলাকার পোস্ট দেখবেন?</Text>
            <View style={styles.scopeRow}>
              {(
                [
                  { id: "both", label: "Both Areas (২টি)" },
                  { id: "primary", label: primaryNb?.nameEn ?? "Primary" },
                  { id: "secondary", label: secondaryNb?.nameEn ?? "Nearby" },
                ] as const
              ).map((opt) => {
                const active = activeScope === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    onPress={() => setActiveScope(opt.id)}
                    style={[styles.scopeBtn, active && styles.scopeBtnActive]}
                  >
                    <Text
                      style={[styles.scopeBtnText, active && { color: "#FFFFFF" }]}
                      numberOfLines={1}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* Picker List */}
        {pickingPrimary ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Select Primary Neighborhood</Text>
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Search Dhaka, Chattogram, Sylhet..."
              placeholderTextColor={ELAKA_COLORS.muted}
              style={styles.searchInput}
            />
            {allQuery.isLoading ? (
              <ActivityIndicator color={ELAKA_COLORS.skyBlue} />
            ) : (
              allNbs.map((nb) => {
                const isSelected = nb.id === primaryId;
                return (
                  <Pressable
                    key={nb.id}
                    onPress={() => {
                      setPrimaryId(nb.id);
                      setSecondaryId(null);
                      setActiveScope("primary");
                      setPickingPrimary(false);
                    }}
                    style={[styles.nbRow, isSelected && styles.nbRowSelected]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.nbName}>
                        {nb.nameEn} · {nb.nameBn}
                      </Text>
                      <Text style={styles.nbSub}>
                        {nb.city} · {nb.landmark}
                      </Text>
                    </View>
                    {isSelected ? (
                      <IconSymbol name="checkmark.seal.fill" size={20} color={ELAKA_COLORS.skyBlue} />
                    ) : null}
                  </Pressable>
                );
              })
            )}
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              Eligible Nearby Neighborhoods (≤ {MAX_SECONDARY_NEIGHBORHOOD_KM} km from{" "}
              {primaryNb?.nameEn})
            </Text>
            {nearbyQuery.isLoading ? (
              <ActivityIndicator color={ELAKA_COLORS.skyBlue} style={{ marginVertical: 14 }} />
            ) : (nearbyQuery.data ?? []).length === 0 ? (
              <Text style={styles.nbSub}>
                No adjacent seeded areas within {MAX_SECONDARY_NEIGHBORHOOD_KM} km for this zone
                yet.
              </Text>
            ) : (
              (nearbyQuery.data ?? []).map((nb) => {
                const isPicked = secondaryId === nb.id;
                return (
                  <Pressable
                    key={nb.id}
                    onPress={() => {
                      const next = isPicked ? null : nb.id;
                      setSecondaryId(next);
                      setActiveScope(next ? "both" : "primary");
                    }}
                    style={[styles.nbRow, isPicked && styles.nbRowPickedSecondary]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.nbName}>
                        {nb.nameEn} · {nb.nameBn}
                      </Text>
                      <Text style={styles.nbSub}>
                        {formatDistance(nb.distanceKm)} away · {nb.landmark}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.connectPill,
                        isPicked && { backgroundColor: ELAKA_COLORS.scarletRed },
                      ]}
                    >
                      <Text style={[styles.connectText, isPicked && { color: "#FFFFFF" }]}>
                        {isPicked ? "Connected" : "+ Connect"}
                      </Text>
                    </View>
                  </Pressable>
                );
              })
            )}
          </View>
        )}

        <Pressable
          onPress={handleSave}
          disabled={saveMutation.isPending}
          style={({ pressed }) => [styles.saveBtn, pressed && { opacity: 0.85 }]}
        >
          {saveMutation.isPending ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.saveBtnText}>Save Neighborhoods · সংরক্ষণ করুন</Text>
          )}
        </Pressable>
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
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
  headerTitle: {
    fontSize: 16.5,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  scrollContent: {
    padding: 16,
    gap: 14,
    paddingBottom: 40,
  },
  ruleBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    borderRadius: 12,
    padding: 12,
  },
  ruleText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: ELAKA_COLORS.inkSecondary,
    fontWeight: "600",
  },
  errorBox: {
    backgroundColor: ELAKA_COLORS.scarletRedSoft,
    padding: 12,
    borderRadius: 12,
  },
  errorText: {
    color: ELAKA_COLORS.scarletRedDark,
    fontWeight: "700",
    fontSize: 13,
  },
  slotsRow: {
    flexDirection: "row",
    gap: 10,
  },
  slotCard: {
    flex: 1,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderWidth: 1.5,
    borderColor: ELAKA_COLORS.border,
    borderRadius: 14,
    padding: 12,
    gap: 3,
  },
  slotBadge: {
    fontSize: 10.5,
    fontWeight: "700",
    color: ELAKA_COLORS.muted,
  },
  slotName: {
    fontSize: 15,
    fontWeight: "900",
    color: ELAKA_COLORS.ink,
  },
  slotBn: {
    fontSize: 12,
    fontWeight: "600",
    color: ELAKA_COLORS.skyBlueDark,
  },
  slotAction: {
    fontSize: 11.5,
    fontWeight: "700",
    color: ELAKA_COLORS.skyBlue,
    marginTop: 4,
  },
  card: {
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    gap: 8,
  },
  cardTitle: {
    fontSize: 14.5,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  scopeRow: {
    flexDirection: "row",
    gap: 8,
  },
  scopeBtn: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: 10,
    backgroundColor: ELAKA_COLORS.cloudWhite,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    alignItems: "center",
  },
  scopeBtnActive: {
    backgroundColor: ELAKA_COLORS.skyBlue,
    borderColor: ELAKA_COLORS.skyBlue,
  },
  scopeBtnText: {
    fontSize: 12,
    fontWeight: "700",
    color: ELAKA_COLORS.inkSecondary,
  },
  searchInput: {
    height: 44,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    backgroundColor: ELAKA_COLORS.cloudWhite,
    fontSize: 14,
    color: ELAKA_COLORS.ink,
  },
  nbRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderBottomWidth: 1,
    borderBottomColor: ELAKA_COLORS.border,
    gap: 8,
  },
  nbRowSelected: {
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
  },
  nbRowPickedSecondary: {
    backgroundColor: ELAKA_COLORS.scarletRedSoft,
  },
  nbName: {
    fontSize: 14,
    fontWeight: "700",
    color: ELAKA_COLORS.ink,
  },
  nbSub: {
    fontSize: 12,
    color: ELAKA_COLORS.muted,
    marginTop: 1,
  },
  connectPill: {
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 99,
  },
  connectText: {
    fontSize: 12,
    fontWeight: "800",
    color: ELAKA_COLORS.skyBlueDark,
  },
  saveBtn: {
    height: 52,
    borderRadius: 14,
    backgroundColor: ELAKA_COLORS.skyBlue,
    alignItems: "center",
    justifyContent: "center",
  },
  saveBtnText: {
    color: "#FFFFFF",
    fontSize: 15.5,
    fontWeight: "800",
  },
  gpsBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    height: 48,
    borderRadius: 13,
    backgroundColor: ELAKA_COLORS.scarletRed,
  },
  gpsBtnText: {
    color: "#FFFFFF",
    fontSize: 14.5,
    fontWeight: "800",
  },
  gpsSuccessBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#DCFCE7",
    borderRadius: 12,
    padding: 11,
  },
  gpsSuccessText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: "700",
    color: "#15803D",
  },
});
