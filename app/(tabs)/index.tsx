import React, { useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { NeighborhoodBar, StatusBadge } from "@/components/elaka-ui";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useElaka, type ElakaUserProfile } from "@/lib/elaka-context";
import { resolveAssetUrl } from "@/lib/elaka-device";
import { trpc } from "@/lib/trpc";
import { parseScope, useElakaWebQuery } from "@/lib/elaka-query";
import {
  ELAKA_COLORS,
  formatBdt,
  formatDistance,
  formatRelativeTime,
  LISTING_CATEGORIES,
} from "@/shared/elaka";

export default function HomeMarketplaceScreen() {
  const router = useRouter();
  const { user, updateLocalUser } = useElaka();
  const { params, setQueryParams } = useElakaWebQuery();
  const urlScope = parseScope(params.scope);
  const [category, setCategory] = useState<string>(
    typeof params.category === "string" ? params.category : "all",
  );
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState(
    typeof params.search === "string" ? params.search : "",
  );
  const [under5k, setUnder5k] = useState(params.maxPrice === "5000");

  const utils = trpc.useUtils();
  const updateNbMutation = trpc.elaka.neighborhoods.update.useMutation();
  const toggleFavMutation = trpc.elaka.listings.toggleFavorite.useMutation({
    onSuccess: () => {
      void utils.elaka.listings.feed.invalidate();
    },
  });

  const feedQuery = trpc.elaka.listings.feed.useQuery(
    {
      scope: urlScope ?? user?.activeScope,
      category,
      search: searchText.trim() || undefined,
      maxPrice: under5k ? 5000 : undefined,
    },
    { enabled: Boolean(user) },
  );

  if (!user) return null;

  const handleCycleScope = async () => {
    if (!user.secondaryNeighborhoodId) return;
    const nextScope =
      user.activeScope === "both"
        ? "primary"
        : user.activeScope === "primary"
          ? "secondary"
          : "both";
    try {
      const updated = await updateNbMutation.mutateAsync({
        primaryNeighborhoodId: user.primaryNeighborhoodId,
        secondaryNeighborhoodId: user.secondaryNeighborhoodId,
        activeScope: nextScope,
      });
      updateLocalUser(updated as ElakaUserProfile);
      setQueryParams({ scope: nextScope });
    } catch {
      // Ignore transient error
    }
  };

  return (
    <ScreenContainer edges={["top", "left", "right"]}>
      <NeighborhoodBar
        user={user}
        scopeOverride={urlScope}
        onOpenNeighborhoods={() => router.push("/neighborhoods")}
        onCycleScope={handleCycleScope}
        rightSlot={
          <>
            <Pressable
              onPress={() => setSearchOpen((v) => !v)}
              style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.7 }]}
            >
              <IconSymbol
                name={searchOpen ? "xmark" : "magnifyingglass"}
                size={21}
                color={ELAKA_COLORS.ink}
              />
            </Pressable>
            <Pressable
              onPress={() => router.push("/neighborhoods")}
              style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.7 }]}
            >
              <IconSymbol name="mappin.and.ellipse" size={21} color={ELAKA_COLORS.skyBlue} />
            </Pressable>
          </>
        }
      />

      {searchOpen ? (
        <View style={styles.searchBarWrap}>
          <IconSymbol name="magnifyingglass" size={18} color={ELAKA_COLORS.muted} />
          <TextInput
            value={searchText}
            onChangeText={(value) => {
              setSearchText(value);
              setQueryParams({ search: value.trim() || undefined });
            }}
            placeholder="Search bicycle, phone, Jamdani, IPS, desk..."
            placeholderTextColor={ELAKA_COLORS.muted}
            style={styles.searchInput}
            autoFocus
          />
          {searchText.length > 0 ? (
            <Pressable
              onPress={() => {
                setSearchText("");
                setQueryParams({ search: undefined });
              }}
            >
              <IconSymbol name="xmark" size={18} color={ELAKA_COLORS.muted} />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View style={styles.chipsStrip}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipsScroll}
        >
          <Pressable
            onPress={() => {
              const next = !under5k;
              setUnder5k(next);
              setQueryParams({ maxPrice: next ? "5000" : undefined });
            }}
            style={({ pressed }) => [
              styles.chip,
              under5k && {
                backgroundColor: ELAKA_COLORS.scarletRed,
                borderColor: ELAKA_COLORS.scarletRed,
              },
              pressed && { opacity: 0.8 },
            ]}
          >
            <Text style={[styles.chipText, under5k && { color: "#FFFFFF" }]}>Under ৳5,000</Text>
          </Pressable>

          {LISTING_CATEGORIES.map((cat) => {
            const active = category === cat.id;
            return (
              <Pressable
                key={cat.id}
                onPress={() => {
                  setCategory(cat.id);
                  setQueryParams({ category: cat.id === "all" ? undefined : cat.id });
                }}
                style={({ pressed }) => [
                  styles.chip,
                  active && styles.chipActive,
                  pressed && { opacity: 0.8 },
                ]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {cat.label} · {cat.bn}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {feedQuery.isLoading ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={ELAKA_COLORS.skyBlue} />
          <Text style={styles.centerText}>
            Finding listings near {user.primaryNeighborhood?.nameEn}...
          </Text>
        </View>
      ) : (
        <FlatList
          data={feedQuery.data ?? []}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={feedQuery.isRefetching}
              onRefresh={() => {
                void feedQuery.refetch();
              }}
              tintColor={ELAKA_COLORS.skyBlue}
            />
          }
          ListHeaderComponent={
            !user.secondaryNeighborhood ? (
              <Pressable
                onPress={() => router.push("/neighborhoods")}
                style={({ pressed }) => [styles.addSecondBanner, pressed && { opacity: 0.85 }]}
              >
                <IconSymbol name="mappin.and.ellipse" size={18} color={ELAKA_COLORS.skyBlue} />
                <Text style={styles.addSecondText}>
                  Connect 1 more nearby neighborhood (within 8 km) to see more local deals →
                </Text>
              </Pressable>
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>No items match your filter</Text>
              <Text style={styles.emptySub}>
                Try clearing filters or be the first neighbor to post in{" "}
                {user.primaryNeighborhood?.nameEn}!
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const imgUri = resolveAssetUrl(item.imageUrl);
            return (
              <Pressable
                onPress={() =>
                  router.push({ pathname: "/listing/[id]", params: { id: String(item.id) } })
                }
                style={({ pressed }) => [styles.card, pressed && { opacity: 0.92 }]}
              >
                <View style={styles.thumbWrap}>
                  {imgUri ? (
                    <Image source={{ uri: imgUri }} style={styles.thumb} contentFit="cover" />
                  ) : (
                    <View style={[styles.thumb, styles.thumbFallback]}>
                      <IconSymbol name="photo" size={28} color={ELAKA_COLORS.skyBlue} />
                    </View>
                  )}
                </View>

                <View style={styles.cardBody}>
                  <Text style={styles.itemTitle} numberOfLines={2}>
                    {item.title}
                  </Text>

                  <Text style={styles.itemMeta} numberOfLines={1}>
                    {item.neighborhoodNameEn} · {formatDistance(item.distanceKm)} ·{" "}
                    {formatRelativeTime(item.createdAt)}
                  </Text>

                  <View style={styles.priceRow}>
                    <Text
                      style={[
                        styles.priceText,
                        item.isFree && { color: ELAKA_COLORS.scarletRed },
                      ]}
                    >
                      {formatBdt(item.priceBdt, item.isFree)}
                    </Text>
                    <StatusBadge status={item.status} isFree={item.isFree} />
                  </View>

                  <View style={styles.cardFooter}>
                    <Text style={styles.sellerChip} numberOfLines={1}>
                      {item.sellerName} · {(item.sellerTrustTenths / 10).toFixed(1)}°
                    </Text>
                    <View style={styles.countsRow}>
                      {item.chatsCount > 0 ? (
                        <View style={styles.countItem}>
                          <IconSymbol name="message.fill" size={14} color={ELAKA_COLORS.muted} />
                          <Text style={styles.countText}>{item.chatsCount}</Text>
                        </View>
                      ) : null}
                      <Pressable
                        onPress={(e) => {
                          e.stopPropagation();
                          toggleFavMutation.mutate({ listingId: item.id });
                        }}
                        style={({ pressed }) => [styles.heartBtn, pressed && { opacity: 0.7 }]}
                      >
                        <IconSymbol
                          name={item.isFavorited ? "heart.fill" : "heart"}
                          size={16}
                          color={item.isFavorited ? ELAKA_COLORS.scarletRed : ELAKA_COLORS.muted}
                        />
                        <Text
                          style={[
                            styles.countText,
                            item.isFavorited && {
                              color: ELAKA_COLORS.scarletRed,
                              fontWeight: "700",
                            },
                          ]}
                        >
                          {item.favoritesCount}
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                </View>
              </Pressable>
            );
          }}
        />
      )}

      <Pressable
        onPress={() => router.push("/create-listing")}
        style={({ pressed }) => [
          styles.fab,
          pressed && { opacity: 0.88, transform: [{ scale: 0.97 }] },
        ]}
      >
        <IconSymbol name="plus" size={20} color="#FFFFFF" />
        <Text style={styles.fabText}>Post · বিক্রি</Text>
      </Pressable>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: ELAKA_COLORS.cloudWhite,
  },
  searchBarWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderBottomWidth: 1,
    borderBottomColor: ELAKA_COLORS.border,
  },
  searchInput: {
    flex: 1,
    height: 38,
    fontSize: 14.5,
    color: ELAKA_COLORS.ink,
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
    gap: 12,
    paddingBottom: 92,
  },
  addSecondBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    padding: 12,
    borderRadius: 12,
    marginBottom: 4,
  },
  addSecondText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: "700",
    color: ELAKA_COLORS.skyBlueDark,
  },
  card: {
    flexDirection: "row",
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 16,
    padding: 12,
    gap: 12,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
  },
  thumbWrap: {
    width: 108,
    height: 108,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: ELAKA_COLORS.cloudWhite,
  },
  thumb: {
    width: "100%",
    height: "100%",
  },
  thumbFallback: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
  },
  cardBody: {
    flex: 1,
    justifyContent: "space-between",
    gap: 4,
  },
  itemTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: ELAKA_COLORS.ink,
    lineHeight: 20,
  },
  itemMeta: {
    fontSize: 12,
    color: ELAKA_COLORS.muted,
  },
  priceRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  priceText: {
    fontSize: 17,
    fontWeight: "900",
    color: ELAKA_COLORS.ink,
  },
  cardFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 2,
  },
  sellerChip: {
    fontSize: 11.5,
    fontWeight: "600",
    color: ELAKA_COLORS.skyBlueDark,
    maxWidth: "60%",
  },
  countsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  countItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  heartBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  countText: {
    fontSize: 12,
    color: ELAKA_COLORS.muted,
    fontWeight: "600",
  },
  centerBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  centerText: {
    fontSize: 13.5,
    color: ELAKA_COLORS.muted,
  },
  emptyBox: {
    alignItems: "center",
    padding: 36,
    gap: 6,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  emptySub: {
    fontSize: 13.5,
    color: ELAKA_COLORS.muted,
    textAlign: "center",
  },
  fab: {
    position: "absolute",
    right: 18,
    bottom: 18,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: ELAKA_COLORS.scarletRed,
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderRadius: 99,
    shadowColor: "#0F172A",
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 5,
  },
  fabText: {
    color: "#FFFFFF",
    fontWeight: "800",
    fontSize: 14.5,
  },
});
