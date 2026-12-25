import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { NeighborhoodBar } from "@/components/elaka-ui";
import { ElakaGoogleMap, type MapPlacePin } from "@/components/elaka-google-map";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useElaka, type ElakaUserProfile } from "@/lib/elaka-context";
import { buildGoogleMapsDirectionsUrl } from "@/lib/elaka-location";
import { trpc } from "@/lib/trpc";
import { parseScope, useElakaWebQuery } from "@/lib/elaka-query";
import { ELAKA_COLORS, formatDistance, PLACE_CATEGORIES } from "@/shared/elaka";

export default function NearbyScreen() {
  const router = useRouter();
  const {
    user,
    updateLocalUser,
    liveCoords,
    locationPermission,
    isLocating,
    locationError,
    requestLiveLocation,
  } = useElaka();

  const { params, setQueryParams } = useElakaWebQuery();
  const urlScope = parseScope(params.scope);
  const [category, setCategory] = useState(
    typeof params.category === "string" ? params.category : "all",
  );
  const [useLiveGps, setUseLiveGps] = useState(params.mode !== "saved");
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const hasAutoPrompted = useRef(false);

  // Add spot form state
  const [spotName, setSpotName] = useState("");
  const [spotCat, setSpotCat] = useState("tea_snacks");
  const [spotAddr, setSpotAddr] = useState("");
  const [spotHours, setSpotHours] = useState("8:00 AM – 10:00 PM");
  const [spotDesc, setSpotDesc] = useState("");

  // Ask for foreground location permission automatically the first time the user opens Nearby
  useEffect(() => {
    if (!user || hasAutoPrompted.current) return;
    if (liveCoords) {
      hasAutoPrompted.current = true;
      return;
    }
    hasAutoPrompted.current = true;
    void requestLiveLocation();
  }, [user, liveCoords, requestLiveLocation]);

  const utils = trpc.useUtils();
  const updateNbMutation = trpc.elaka.neighborhoods.update.useMutation();
  const createPlaceMutation = trpc.elaka.places.create.useMutation({
    onSuccess: () => {
      utils.elaka.places.discoverNearby.invalidate();
      utils.elaka.places.list.invalidate();
      setAddOpen(false);
      setSpotName("");
      setSpotAddr("");
      setSpotDesc("");
    },
  });

  const activeLiveMode = useLiveGps && Boolean(liveCoords);

  const nearbyQuery = trpc.elaka.places.discoverNearby.useQuery(
    {
      lat: liveCoords?.lat,
      lng: liveCoords?.lng,
      useLiveCoords: activeLiveMode,
      scope: urlScope ?? user?.activeScope,
      category,
    },
    { enabled: Boolean(user) },
  );

  if (!user) return null;

  const places: MapPlacePin[] = (nearbyQuery.data?.places ?? []) as MapPlacePin[];
  const originLat =
    nearbyQuery.data?.originLat ??
    (activeLiveMode && liveCoords ? liveCoords.lat : user.primaryNeighborhood?.lat ?? 23.7465);
  const originLng =
    nearbyQuery.data?.originLng ??
    (activeLiveMode && liveCoords ? liveCoords.lng : user.primaryNeighborhood?.lng ?? 90.376);
  const areaLabel =
    nearbyQuery.data?.detectedAreaLabel ??
    (user.primaryNeighborhood
      ? `${user.primaryNeighborhood.nameEn}, ${user.primaryNeighborhood.city}`
      : "Dhaka");

  const selectedPlace = places.find((p) => p.id === selectedPlaceId) ?? places[0] ?? null;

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

  const handleRequestGps = async () => {
    setUseLiveGps(true);
    setQueryParams({ mode: "live" });
    const coords = await requestLiveLocation();
    if (coords) {
      setSelectedPlaceId(null);
    }
  };

  const handleAddSpot = async () => {
    if (!spotName.trim() || !spotAddr.trim() || !spotDesc.trim()) return;
    await createPlaceMutation.mutateAsync({
      name: spotName.trim(),
      category: spotCat,
      address: spotAddr.trim(),
      openHours: spotHours.trim() || "9:00 AM – 9:00 PM",
      description: spotDesc.trim(),
      neighborhoodId: user.primaryNeighborhoodId,
      lat: liveCoords?.lat,
      lng: liveCoords?.lng,
    });
  };

  return (
    <ScreenContainer edges={["top", "left", "right"]}>
      <NeighborhoodBar
        user={user}
        scopeOverride={urlScope}
        onOpenNeighborhoods={() => router.push("/neighborhoods")}
        onCycleScope={handleCycleScope}
        rightSlot={
          <Pressable
            onPress={() => setAddOpen(true)}
            style={({ pressed }) => [styles.addSpotPill, pressed && { opacity: 0.8 }]}
          >
            <IconSymbol name="plus" size={16} color="#FFFFFF" />
            <Text style={styles.addSpotText}>Add Spot</Text>
          </Pressable>
        }
      />

      {/* Location Permission Prompt Banner (shown whenever live GPS is not yet granted) */}
      {!liveCoords ? (
        <View style={styles.permBanner}>
          <View style={styles.permIconCircle}>
            <IconSymbol name="location.fill" size={18} color={ELAKA_COLORS.skyBlue} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.permTitle}>
              {locationPermission === "denied"
                ? "Location permission is off"
                : "Allow Live Location for Google Maps"}
            </Text>
            <Text style={styles.permSub}>
              {locationError ??
                "Currently showing your saved area. Share your GPS to see real nearby places around you."}
            </Text>
          </View>
          <Pressable
            onPress={handleRequestGps}
            disabled={isLocating}
            style={({ pressed }) => [styles.permBtn, pressed && { opacity: 0.85 }]}
          >
            {isLocating ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.permBtnText}>Allow GPS</Text>
            )}
          </Pressable>
        </View>
      ) : (
        <View style={styles.modeBar}>
          <Pressable
            onPress={() => {
              setUseLiveGps(true);
              setQueryParams({ mode: "live" });
              setSelectedPlaceId(null);
            }}
            style={({ pressed }) => [
              styles.modePill,
              activeLiveMode && styles.modePillActive,
              pressed && { opacity: 0.85 },
            ]}
          >
            <IconSymbol
              name="location.fill"
              size={14}
              color={activeLiveMode ? "#FFFFFF" : ELAKA_COLORS.skyBlueDark}
            />
            <Text style={[styles.modePillText, activeLiveMode && styles.modePillTextActive]}>
              My Live GPS
            </Text>
          </Pressable>

          <Pressable
            onPress={() => {
              setUseLiveGps(false);
              setQueryParams({ mode: "saved" });
              setSelectedPlaceId(null);
            }}
            style={({ pressed }) => [
              styles.modePill,
              !activeLiveMode && styles.modePillActive,
              pressed && { opacity: 0.85 },
            ]}
          >
            <IconSymbol
              name="mappin.and.ellipse"
              size={14}
              color={!activeLiveMode ? "#FFFFFF" : ELAKA_COLORS.skyBlueDark}
            />
            <Text style={[styles.modePillText, !activeLiveMode && styles.modePillTextActive]}>
              Saved Areas ({user.primaryNeighborhood?.nameEn ?? "Elaka"})
            </Text>
          </Pressable>
        </View>
      )}

      {/* Interactive Google Maps Panel */}
      <View style={styles.mapContainer}>
        <ElakaGoogleMap
          originLat={originLat}
          originLng={originLng}
          isLiveGps={activeLiveMode}
          areaLabel={areaLabel}
          places={places}
          selectedPlace={selectedPlace}
          onSelectPlace={(id) => setSelectedPlaceId(id)}
          onRequestGps={handleRequestGps}
          isLocating={isLocating}
          height={230}
        />
      </View>

      {/* Category Chips */}
      <View style={styles.chipsStrip}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsScroll}
        >
          {PLACE_CATEGORIES.map((c) => {
            const active = category === c.id;
            return (
              <Pressable
                key={c.id}
                onPress={() => {
                  setCategory(c.id);
                  setQueryParams({ category: c.id === "all" ? undefined : c.id });
                }}
                style={({ pressed }) => [
                  styles.chip,
                  active && styles.chipActive,
                  pressed && { opacity: 0.8 },
                ]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {c.label} · {c.bn}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {nearbyQuery.isLoading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={ELAKA_COLORS.skyBlue} />
          <Text style={styles.loadingText}>
            {activeLiveMode ? "Finding nearby places around your GPS..." : "Loading local places..."}
          </Text>
        </View>
      ) : places.length === 0 ? (
        <View style={styles.centerBox}>
          <IconSymbol name="map.fill" size={34} color={ELAKA_COLORS.skyBlue} />
          <Text style={styles.emptyTitle}>No matching places in this category</Text>
          <Text style={styles.emptySub}>Try switching to All Spots or recommend a local spot.</Text>
        </View>
      ) : (
        <FlatList
          data={places}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => {
            const isSelected = selectedPlace?.id === item.id;
            const catMeta = PLACE_CATEGORIES.find((c) => c.id === item.category);
            return (
              <Pressable
                onPress={() => setSelectedPlaceId(item.id)}
                style={({ pressed }) => [
                  styles.placeCard,
                  isSelected && styles.placeCardSelected,
                  pressed && { opacity: 0.9 },
                ]}
              >
                <View style={styles.placeTopRow}>
                  <View style={styles.tagsLeft}>
                    <View style={styles.catTag}>
                      <Text style={styles.catTagText}>
                        {catMeta ? `${catMeta.label} · ${catMeta.bn}` : item.category}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.sourceBadge,
                        item.source === "live_map"
                          ? styles.sourceBadgeLive
                          : styles.sourceBadgeElaka,
                      ]}
                    >
                      <Text
                        style={[
                          styles.sourceBadgeText,
                          {
                            color:
                              item.source === "live_map"
                                ? "#15803D"
                                : ELAKA_COLORS.scarletRedDark,
                          },
                        ]}
                      >
                        {item.source === "live_map" ? "Live Nearby" : "Elaka Spot"}
                      </Text>
                    </View>
                  </View>
                  <View style={styles.ratingRow}>
                    <IconSymbol name="star.fill" size={14} color="#F59E0B" />
                    <Text style={styles.ratingBold}>{(item.ratingTenths / 10).toFixed(1)}</Text>
                  </View>
                </View>

                <Text style={styles.placeName}>{item.name}</Text>
                <Text style={styles.placeDesc} numberOfLines={2}>
                  {(item as any).description}
                </Text>

                <View style={styles.placeFooter}>
                  <View style={{ flex: 1, gap: 4 }}>
                    <View style={styles.metaItem}>
                      <IconSymbol name="mappin.and.ellipse" size={14} color={ELAKA_COLORS.scarletRed} />
                      <Text style={styles.metaText} numberOfLines={1}>
                        {formatDistance(item.distanceKm)} · {item.address}
                      </Text>
                    </View>
                    <View style={styles.metaItem}>
                      <IconSymbol name="clock" size={14} color={ELAKA_COLORS.skyBlue} />
                      <Text style={styles.metaText} numberOfLines={1}>
                        {item.openHours}
                      </Text>
                    </View>
                  </View>

                  <Pressable
                    onPress={() =>
                      Linking.openURL(
                        buildGoogleMapsDirectionsUrl(
                          item.lat,
                          item.lng,
                          activeLiveMode && liveCoords
                            ? { lat: liveCoords.lat, lng: liveCoords.lng }
                            : null,
                        ),
                      )
                    }
                    style={({ pressed }) => [styles.cardDirBtn, pressed && { opacity: 0.85 }]}
                  >
                    <IconSymbol
                      name="arrow.triangle.turn.up.right.diamond.fill"
                      size={14}
                      color={ELAKA_COLORS.skyBlueDark}
                    />
                    <Text style={styles.cardDirText}>Maps</Text>
                  </Pressable>
                </View>
              </Pressable>
            );
          }}
        />
      )}

      {/* Recommend a Local Spot Modal */}
      <Modal
        visible={addOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setAddOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Recommend a Nearby Spot</Text>
              <Pressable onPress={() => setAddOpen(false)}>
                <IconSymbol name="xmark" size={22} color={ELAKA_COLORS.ink} />
              </Pressable>
            </View>
            {liveCoords ? (
              <View style={styles.gpsPinNotice}>
                <IconSymbol name="location.fill" size={14} color="#16A34A" />
                <Text style={styles.gpsPinNoticeText}>
                  Will pin automatically at your live GPS ({liveCoords.lat.toFixed(4)},{" "}
                  {liveCoords.lng.toFixed(4)})
                </Text>
              </View>
            ) : null}
            <ScrollView contentContainerStyle={{ gap: 10 }}>
              <TextInput
                value={spotName}
                onChangeText={setSpotName}
                placeholder="Shop or spot name (e.g. Rahim Bhai Tailors)"
                placeholderTextColor={ELAKA_COLORS.muted}
                style={styles.input}
              />
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6 }}
              >
                {PLACE_CATEGORIES.filter((c) => c.id !== "all").map((c) => (
                  <Pressable
                    key={c.id}
                    onPress={() => setSpotCat(c.id)}
                    style={[styles.chip, spotCat === c.id && styles.chipActive]}
                  >
                    <Text style={[styles.chipText, spotCat === c.id && styles.chipTextActive]}>
                      {c.label}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
              <TextInput
                value={spotAddr}
                onChangeText={setSpotAddr}
                placeholder="Street / landmark address"
                placeholderTextColor={ELAKA_COLORS.muted}
                style={styles.input}
              />
              <TextInput
                value={spotHours}
                onChangeText={setSpotHours}
                placeholder="Opening hours"
                placeholderTextColor={ELAKA_COLORS.muted}
                style={styles.input}
              />
              <TextInput
                value={spotDesc}
                onChangeText={setSpotDesc}
                placeholder="Why neighbors love this spot..."
                placeholderTextColor={ELAKA_COLORS.muted}
                multiline
                style={[styles.input, { height: 84, textAlignVertical: "top", paddingTop: 10 }]}
              />
              <Pressable
                onPress={handleAddSpot}
                disabled={createPlaceMutation.isPending}
                style={({ pressed }) => [styles.submitBtn, pressed && { opacity: 0.85 }]}
              >
                <Text style={styles.submitBtnText}>
                  {createPlaceMutation.isPending ? "Saving..." : "Save Local Spot"}
                </Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  addSpotPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: ELAKA_COLORS.skyBlue,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 99,
  },
  addSpotText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "800",
  },
  permBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#BAE6FD",
  },
  permIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 99,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  permTitle: {
    fontSize: 13,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  permSub: {
    fontSize: 11.5,
    lineHeight: 16,
    color: ELAKA_COLORS.inkSecondary,
    marginTop: 1,
  },
  permBtn: {
    backgroundColor: ELAKA_COLORS.scarletRed,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    minWidth: 78,
    alignItems: "center",
  },
  permBtnText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "800",
  },
  modeBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 4,
    backgroundColor: ELAKA_COLORS.cardWhite,
  },
  modePill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 7,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    backgroundColor: ELAKA_COLORS.cloudWhite,
  },
  modePillActive: {
    backgroundColor: ELAKA_COLORS.skyBlue,
    borderColor: ELAKA_COLORS.skyBlue,
  },
  modePillText: {
    fontSize: 12,
    fontWeight: "800",
    color: ELAKA_COLORS.skyBlueDark,
  },
  modePillTextActive: {
    color: "#FFFFFF",
  },
  mapContainer: {
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 10,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderBottomWidth: 1,
    borderBottomColor: ELAKA_COLORS.border,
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
    gap: 10,
    paddingBottom: 40,
  },
  placeCard: {
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    gap: 6,
  },
  placeCardSelected: {
    borderColor: ELAKA_COLORS.skyBlue,
    borderWidth: 1.5,
  },
  placeTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  tagsLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
  },
  catTag: {
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  catTagText: {
    fontSize: 11,
    fontWeight: "800",
    color: ELAKA_COLORS.skyBlueDark,
  },
  sourceBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
  },
  sourceBadgeLive: {
    backgroundColor: "#DCFCE7",
  },
  sourceBadgeElaka: {
    backgroundColor: ELAKA_COLORS.scarletRedSoft,
  },
  sourceBadgeText: {
    fontSize: 10.5,
    fontWeight: "800",
  },
  ratingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  ratingBold: {
    fontSize: 13,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  placeName: {
    fontSize: 15.5,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  placeDesc: {
    fontSize: 13.5,
    lineHeight: 19,
    color: ELAKA_COLORS.inkSecondary,
  },
  placeFooter: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 4,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: ELAKA_COLORS.border,
  },
  metaItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  metaText: {
    flex: 1,
    fontSize: 12,
    color: ELAKA_COLORS.muted,
    fontWeight: "600",
  },
  cardDirBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
  },
  cardDirText: {
    fontSize: 12,
    fontWeight: "800",
    color: ELAKA_COLORS.skyBlueDark,
  },
  centerBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 8,
  },
  loadingText: {
    fontSize: 13,
    color: ELAKA_COLORS.muted,
    fontWeight: "600",
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  emptySub: {
    fontSize: 13,
    color: ELAKA_COLORS.muted,
    textAlign: "center",
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.5)",
    justifyContent: "flex-end",
  },
  modalCard: {
    backgroundColor: "#FFFFFF",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 20,
    maxHeight: "84%",
    gap: 12,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  gpsPinNotice: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#DCFCE7",
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
  },
  gpsPinNoticeText: {
    fontSize: 11.5,
    fontWeight: "700",
    color: "#15803D",
  },
  input: {
    height: 46,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 13,
    fontSize: 14.5,
    color: ELAKA_COLORS.ink,
    backgroundColor: ELAKA_COLORS.cloudWhite,
  },
  submitBtn: {
    height: 48,
    borderRadius: 12,
    backgroundColor: ELAKA_COLORS.skyBlue,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  submitBtnText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "800",
  },
});
