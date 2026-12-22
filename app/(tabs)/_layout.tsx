import { Slot, Tabs, usePathname, useRouter } from "expo-router";
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { HapticTab } from "@/components/haptic-tab";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { useElaka } from "@/lib/elaka-context";
import { trpc } from "@/lib/trpc";
import { ELAKA_COLORS } from "@/shared/elaka";

export default function TabLayout() {
  const insets = useSafeAreaInsets();
  const { user } = useElaka();
  const chatsQuery = trpc.elaka.chats.list.useQuery(undefined, {
    enabled: Boolean(user),
    refetchInterval: 15_000,
  });

  const totalUnread = (chatsQuery.data ?? []).reduce((sum, t) => sum + t.unreadCount, 0);
  const bottomPadding = Platform.OS === "web" ? 10 : Math.max(insets.bottom, 8);
  const tabBarHeight = 58 + bottomPadding;

  if (Platform.OS === "web") {
    return <ResponsiveWebShell totalUnread={totalUnread} />;
  }

  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: ELAKA_COLORS.skyBlue,
        tabBarInactiveTintColor: ELAKA_COLORS.muted,
        headerShown: false,
        tabBarButton: HapticTab,
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: "700",
        },
        tabBarStyle: {
          paddingTop: 6,
          paddingBottom: bottomPadding,
          height: tabBarHeight,
          backgroundColor: ELAKA_COLORS.cardWhite,
          borderTopColor: ELAKA_COLORS.border,
          borderTopWidth: 1,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Home",
          tabBarIcon: ({ color }) => <IconSymbol size={24} name="house.fill" color={color} />,
        }}
      />
      <Tabs.Screen
        name="community"
        options={{
          title: "Community",
          tabBarIcon: ({ color }) => (
            <IconSymbol size={23} name="bubble.left.and.bubble.right.fill" color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="nearby"
        options={{
          title: "Nearby",
          tabBarIcon: ({ color }) => <IconSymbol size={24} name="map.fill" color={color} />,
        }}
      />
      <Tabs.Screen
        name="chats"
        options={{
          title: "Chats",
          tabBarIcon: ({ color }) => (
            <View style={{ position: "relative" }}>
              <IconSymbol size={23} name="message.fill" color={color} />
              {totalUnread > 0 ? (
                <View
                  style={{
                    position: "absolute",
                    top: -4,
                    right: -8,
                    backgroundColor: ELAKA_COLORS.scarletRed,
                    borderRadius: 99,
                    minWidth: 16,
                    height: 16,
                    alignItems: "center",
                    justifyContent: "center",
                    paddingHorizontal: 4,
                  }}
                >
                  <Text style={{ color: "#FFFFFF", fontSize: 10, fontWeight: "800" }}>
                    {totalUnread > 9 ? "9+" : totalUnread}
                  </Text>
                </View>
              ) : null}
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "My Elaka",
          tabBarIcon: ({ color }) => <IconSymbol size={24} name="person.fill" color={color} />,
        }}
      />
    </Tabs>
  );
}

const WEB_NAV = [
  { path: "/", label: "Home", bn: "হোম", icon: "⌂" },
  { path: "/community", label: "Community", bn: "পাড়া", icon: "◌" },
  { path: "/nearby", label: "Nearby", bn: "আশেপাশে", icon: "⌖" },
  { path: "/chats", label: "Chats", bn: "চ্যাট", icon: "▱" },
  { path: "/profile", label: "My Elaka", bn: "আমার এলাকা", icon: "◉" },
];

function ResponsiveWebShell({ totalUnread }: { totalUnread: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const { width } = useWindowDimensions();
  const isWide = width >= 900;

  const go = (path: string) => {
    router.replace(path as never);
  };

  const isActive = (path: string) =>
    path === "/" ? pathname === "/" || pathname === "/index" : pathname.startsWith(path);

  const nav = (
    <View style={isWide ? styles.webSidebar : styles.webBottomNav}>
      {isWide ? (
        <View style={styles.sidebarBrand}>
          <View style={styles.brandMark}>
            <Text style={styles.brandMarkText}>এ</Text>
          </View>
          <View>
            <Text style={styles.brandName}>Elaka</Text>
            <Text style={styles.brandBn}>এলাকা · Bangladesh</Text>
          </View>
        </View>
      ) : null}

      <View style={isWide ? styles.sidebarLinks : styles.bottomLinks}>
        {WEB_NAV.map((item) => {
          const active = isActive(item.path);
          return (
            <Pressable
              key={item.path}
              onPress={() => go(item.path)}
              style={({ pressed }) => [
                isWide ? styles.sidebarLink : styles.bottomLink,
                active && (isWide ? styles.sidebarLinkActive : styles.bottomLinkActive),
                pressed && { opacity: 0.72 },
              ]}
            >
              <Text style={[isWide ? styles.sidebarIcon : styles.bottomIcon, active && styles.activeNavText]}>
                {item.icon}
              </Text>
              <View style={isWide ? styles.navCopy : undefined}>
                <Text style={[isWide ? styles.sidebarLabel : styles.bottomLabel, active && styles.activeNavText]}>
                  {item.label}
                </Text>
                {isWide ? <Text style={styles.navBn}>{item.bn}</Text> : null}
              </View>
              {item.path === "/chats" && totalUnread > 0 ? (
                <View style={isWide ? styles.sidebarBadge : styles.bottomBadge}>
                  <Text style={styles.badgeText}>{totalUnread > 9 ? "9+" : totalUnread}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>

      {isWide ? (
        <View style={styles.sidebarFooter}>
          <Text style={styles.footerHeadline}>পাশের বাড়ির বিশ্বাসেই কেনাবেচা</Text>
          <Text style={styles.footerCopy}>Trade with verified neighbors around your block.</Text>
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={styles.webRoot}>
      {isWide ? nav : null}
      <View style={styles.webMain}>
        {isWide ? (
          <View style={styles.webTopbar}>
            <View>
              <Text style={styles.topbarEyebrow}>YOUR NEIGHBORHOOD, ONLINE</Text>
              <Text style={styles.topbarTitle}>A closer way to buy, sell and connect.</Text>
            </View>
            <Pressable onPress={() => go("/create-listing")} style={styles.topbarCta}>
              <Text style={styles.topbarCtaText}>+ Post a listing</Text>
            </Pressable>
          </View>
        ) : null}
        <View style={styles.webContent}>
          <Slot />
        </View>
      </View>
      {!isWide ? nav : null}
    </View>
  );
}

const styles = StyleSheet.create({
  webRoot: {
    flex: 1,
    flexDirection: "row",
    backgroundColor: ELAKA_COLORS.cloudWhite,
    minHeight: "100%",
  },
  webSidebar: {
    width: 248,
    paddingHorizontal: 18,
    paddingTop: 28,
    paddingBottom: 24,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRightWidth: 1,
    borderRightColor: ELAKA_COLORS.border,
    justifyContent: "space-between",
  },
  sidebarBrand: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    paddingHorizontal: 8,
    marginBottom: 34,
  },
  brandMark: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: ELAKA_COLORS.skyBlue,
    alignItems: "center",
    justifyContent: "center",
  },
  brandMarkText: {
    color: "#FFFFFF",
    fontSize: 25,
    fontWeight: "900",
  },
  brandName: {
    color: ELAKA_COLORS.ink,
    fontSize: 21,
    fontWeight: "900",
  },
  brandBn: {
    color: ELAKA_COLORS.skyBlueDark,
    fontSize: 11,
    fontWeight: "700",
  },
  sidebarLinks: {
    gap: 8,
    flex: 1,
  },
  sidebarLink: {
    minHeight: 58,
    borderRadius: 14,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  sidebarLinkActive: {
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
  },
  sidebarIcon: {
    width: 28,
    textAlign: "center",
    color: ELAKA_COLORS.muted,
    fontSize: 24,
    fontWeight: "800",
  },
  sidebarLabel: {
    color: ELAKA_COLORS.inkSecondary,
    fontSize: 14,
    fontWeight: "800",
  },
  navCopy: {
    flex: 1,
  },
  navBn: {
    color: ELAKA_COLORS.muted,
    fontSize: 11,
    marginTop: 1,
  },
  activeNavText: {
    color: ELAKA_COLORS.skyBlueDark,
  },
  sidebarBadge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: ELAKA_COLORS.scarletRed,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 5,
  },
  badgeText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "900",
  },
  sidebarFooter: {
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    borderRadius: 14,
    padding: 13,
    gap: 4,
  },
  footerHeadline: {
    color: ELAKA_COLORS.skyBlueDark,
    fontSize: 12,
    fontWeight: "900",
  },
  footerCopy: {
    color: ELAKA_COLORS.muted,
    fontSize: 11,
    lineHeight: 16,
  },
  webMain: {
    flex: 1,
    minWidth: 0,
  },
  webTopbar: {
    minHeight: 88,
    paddingHorizontal: 34,
    paddingVertical: 18,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderBottomWidth: 1,
    borderBottomColor: ELAKA_COLORS.border,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  topbarEyebrow: {
    color: ELAKA_COLORS.skyBlueDark,
    fontSize: 10,
    fontWeight: "900",
    letterSpacing: 1.2,
  },
  topbarTitle: {
    color: ELAKA_COLORS.ink,
    fontSize: 20,
    fontWeight: "900",
    marginTop: 4,
  },
  topbarCta: {
    backgroundColor: ELAKA_COLORS.scarletRed,
    borderRadius: 99,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  topbarCtaText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "900",
  },
  webContent: {
    flex: 1,
    width: "100%",
    maxWidth: 1280,
    alignSelf: "center",
  },
  webBottomNav: {
    minHeight: 68,
    paddingTop: 6,
    paddingBottom: 8,
    paddingHorizontal: 8,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderTopWidth: 1,
    borderTopColor: ELAKA_COLORS.border,
    flexDirection: "row",
    justifyContent: "space-around",
  },
  bottomLinks: {
    flex: 1,
    flexDirection: "row",
    justifyContent: "space-around",
  },
  bottomLink: {
    minWidth: 54,
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    gap: 1,
    position: "relative",
  },
  bottomLinkActive: {
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
  },
  bottomIcon: {
    color: ELAKA_COLORS.muted,
    fontSize: 22,
    fontWeight: "800",
  },
  bottomLabel: {
    color: ELAKA_COLORS.muted,
    fontSize: 10,
    fontWeight: "800",
  },
  bottomBadge: {
    position: "absolute",
    top: 1,
    right: 2,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: ELAKA_COLORS.scarletRed,
    alignItems: "center",
    justifyContent: "center",
  },
});
