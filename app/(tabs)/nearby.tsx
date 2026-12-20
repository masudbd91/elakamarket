import React, { useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Svg, { Circle, G, Line, Rect, Text as SvgText } from "react-native-svg";
import { useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { NeighborhoodBar } from "@/components/elaka-ui";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useElaka, type ElakaUserProfile } from "@/lib/elaka-context";
import { trpc } from "@/lib/trpc";
import { ELAKA_COLORS, formatDistance, PLACE_CATEGORIES } from "@/shared/elaka";

export default function NearbyScreen() {
  const router = useRouter();
  const { user, updateLocalUser } = useElaka();
  const [category, setCategory] = useState("all");
  const [selectedPlaceId, setSelectedPlaceId] = useState<number | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  // Add spot form state
  const [spotName, setSpotName] = useState("");
  const [spotCat, setSpotCat] = useState("tea_snacks");
  const [spotAddr, setSpotAddr] = useState("");
  const [spotHours, setSpotHours] = useState("8:00 AM – 10:00 PM");
  const [spotDesc, setSpotDesc] = useState("");

  const utils = trpc.useUtils();
  const updateNbMutation = trpc.elaka.neighborhoods.update.useMutation();
  const createPlaceMutation = trpc.elaka.places.create.useMutation({
    onSuccess: () => {
      utils.elaka.places.list.invalidate();
      setAddOpen(false);
      setSpotName("");
      setSpotAddr("");
      setSpotDesc("");
    },
  });

  const placesQuery = trpc.elaka.places.list.useQuery(
    { scope: user?.activeScope, category },
    { enabled: Boolean(user) },
  );

  const places = placesQuery.data ?? [];

  // Project lat/lng onto a clean 340x190 interactive SVG neighborhood map
  const mapProjection = useMemo(() => {
    const originLat = user?.primaryNeighborhood?.lat ?? 23.7465;
    const originLng = user?.primaryNeighborhood?.lng ?? 90.376;
    const lats = [originLat, ...places.map((p) => p.lat)];
    const lngs = [originLng, ...places.map((p) => p.lng)];
    if (user?.secondaryNeighborhood) {
      lats.push(user.secondaryNeighborhood.lat);
      lngs.push(user.secondaryNeighborhood.lng);
    }
    const minLat = Math.min(...lats) - 0.008;
    const maxLat = Math.max(...lats) + 0.008;
    const minLng = Math.min(...lngs) - 0.01;
    const maxLng = Math.max(...lngs) + 0.01;

    const toXY = (lat: number, lng: number) => ({
      x: 24 + ((lng - minLng) / Math.max(0.001, maxLng - minLng)) * 292,
      y: 168 - ((lat - minLat) / Math.max(0.001, maxLat - minLat)) * 144,
    });

    return { toXY, originLat, originLng };
  }, [places, user]);

  if (!user) return null;

  const selectedPlace = places.find((p) => p.id === selectedPlaceId) ?? places[0] ?? null;
  const primaryPos = mapProjection.toXY(mapProjection.originLat, mapProjection.originLng);
  const secondaryPos = user.secondaryNeighborhood
    ? mapProjection.toXY(user.secondaryNeighborhood.lat, user.secondaryNeighborhood.lng)
    : null;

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
    });
  };

  return (
    <ScreenContainer edges={["top", "left", "right"]}>
      <NeighborhoodBar
        user={user}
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

      {/* Interactive Neighborhood Discovery Map */}
      <View style={styles.mapContainer}>
        <Svg width="100%" height={192} viewBox="0 0 340 192">
          <Rect x={0} y={0} width={340} height={192} rx={16} fill="#EAF5FC" />
          {/* Subtle city block grid */}
          {[40, 80, 120, 160].map((y) => (
            <Line key={`h${y}`} x1={0} y1={y} x2={340} y2={y} stroke="#D4E8F5" strokeWidth={1} />
          ))}
          {[68, 136, 204, 272].map((x) => (
            <Line key={`v${x}`} x1={x} y1={0} x2={x} y2={192} stroke="#D4E8F5" strokeWidth={1} />
          ))}

          {/* Primary neighborhood coverage halo */}
          <Circle
            cx={primaryPos.x}
            cy={primaryPos.y}
            r={44}
            fill="rgba(44, 153, 214, 0.16)"
            stroke={ELAKA_COLORS.skyBlue}
            strokeDasharray="4 3"
            strokeWidth={1.5}
          />
          <Circle cx={primaryPos.x} cy={primaryPos.y} r={5} fill={ELAKA_COLORS.skyBlue} />
          <SvgText
            x={primaryPos.x}
            y={primaryPos.y - 10}
            fontSize={10}
            fontWeight="700"
            fill={ELAKA_COLORS.skyBlueDark}
            textAnchor="middle"
          >
            {user.primaryNeighborhood?.nameEn ?? "Primary"}
          </SvgText>

          {/* Secondary neighborhood coverage halo */}
          {secondaryPos && user.secondaryNeighborhood ? (
            <G>
              <Circle
                cx={secondaryPos.x}
                cy={secondaryPos.y}
                r={36}
                fill="rgba(235, 47, 51, 0.10)"
                stroke={ELAKA_COLORS.scarletRed}
                strokeDasharray="4 3"
                strokeWidth={1.2}
              />
              <Circle cx={secondaryPos.x} cy={secondaryPos.y} r={4.5} fill={ELAKA_COLORS.scarletRed} />
              <SvgText
                x={secondaryPos.x}
                y={secondaryPos.y - 9}
                fontSize={9.5}
                fontWeight="700"
                fill={ELAKA_COLORS.scarletRedDark}
                textAnchor="middle"
              >
                {user.secondaryNeighborhood.nameEn}
              </SvgText>
            </G>
          ) : null}

          {/* Local Place Pins */}
          {places.map((p) => {
            const pos = mapProjection.toXY(p.lat, p.lng);
            const active = selectedPlace?.id === p.id;
            return (
              <G key={p.id} onPress={() => setSelectedPlaceId(p.id)}>
                <Circle
                  cx={pos.x}
                  cy={pos.y}
                  r={active ? 10 : 7}
                  fill={active ? ELAKA_COLORS.scarletRed : "#FFFFFF"}
                  stroke={active ? "#FFFFFF" : ELAKA_COLORS.skyBlue}
                  strokeWidth={2.2}
                />
                <Circle
                  cx={pos.x}
                  cy={pos.y}
                  r={active ? 3.5 : 2.5}
                  fill={active ? "#FFFFFF" : ELAKA_COLORS.scarletRed}
                />
              </G>
            );
          })}
        </Svg>

        {selectedPlace ? (
          <View style={styles.mapCallout}>
            <View style={{ flex: 1 }}>
              <Text style={styles.calloutTitle} numberOfLines={1}>
                {selectedPlace.name}
              </Text>
              <Text style={styles.calloutMeta} numberOfLines={1}>
                {selectedPlace.neighborhoodNameEn} · {formatDistance(selectedPlace.distanceKm)} ·{" "}
                {selectedPlace.openHours}
              </Text>
            </View>
            <View style={styles.ratingPill}>
              <IconSymbol name="star.fill" size={13} color="#F59E0B" />
              <Text style={styles.ratingText}>{(selectedPlace.ratingTenths / 10).toFixed(1)}</Text>
            </View>
          </View>
        ) : null}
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
                onPress={() => setCategory(c.id)}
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

      {placesQuery.isLoading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={ELAKA_COLORS.skyBlue} />
        </View>
      ) : (
        <FlatList
          data={places}
          keyExtractor={(item) => String(item.id)}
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
                  <View style={styles.catTag}>
                    <Text style={styles.catTagText}>
                      {catMeta ? `${catMeta.label} · ${catMeta.bn}` : item.category}
                    </Text>
                  </View>
                  <View style={styles.ratingRow}>
                    <IconSymbol name="star.fill" size={14} color="#F59E0B" />
                    <Text style={styles.ratingBold}>{(item.ratingTenths / 10).toFixed(1)}</Text>
                    <Text style={styles.reviewsMuted}>({item.reviewsCount})</Text>
                  </View>
                </View>

                <Text style={styles.placeName}>{item.name}</Text>
                <Text style={styles.placeDesc}>{item.description}</Text>

                <View style={styles.placeFooter}>
                  <View style={styles.metaItem}>
                    <IconSymbol name="mappin.and.ellipse" size={14} color={ELAKA_COLORS.scarletRed} />
                    <Text style={styles.metaText} numberOfLines={1}>
                      {formatDistance(item.distanceKm)} · {item.address}
                    </Text>
                  </View>
                  <View style={styles.metaItem}>
                    <IconSymbol name="clock" size={14} color={ELAKA_COLORS.skyBlue} />
                    <Text style={styles.metaText}>
                      {item.openHours}
                      {item.phoneHint ? ` · ${item.phoneHint}` : ""}
                    </Text>
                  </View>
                </View>
              </Pressable>
            );
          }}
        />
      )}

      {/* Recommend a Local Spot Modal */}
      <Modal visible={addOpen} transparent animationType="slide" onRequestClose={() => setAddOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Recommend a Nearby Spot</Text>
              <Pressable onPress={() => setAddOpen(false)}>
                <IconSymbol name="xmark" size={22} color={ELAKA_COLORS.ink} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ gap: 10 }}>
              <TextInput
                value={spotName}
                onChangeText={setSpotName}
                placeholder="Shop or spot name (e.g. Rahim Bhai Tailors)"
                placeholderTextColor={ELAKA_COLORS.muted}
                style={styles.input}
              />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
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
  mapContainer: {
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 10,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderBottomWidth: 1,
    borderBottomColor: ELAKA_COLORS.border,
    gap: 8,
  },
  mapCallout: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: ELAKA_COLORS.cloudWhite,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 8,
  },
  calloutTitle: {
    fontSize: 14,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  calloutMeta: {
    fontSize: 12,
    color: ELAKA_COLORS.muted,
    marginTop: 1,
  },
  ratingPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: "#FFFBEB",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 99,
  },
  ratingText: {
    fontSize: 12.5,
    fontWeight: "800",
    color: "#92400E",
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
  reviewsMuted: {
    fontSize: 12,
    color: ELAKA_COLORS.muted,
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
    gap: 4,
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
  centerBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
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
    maxHeight: "82%",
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
