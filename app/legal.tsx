import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { ScreenContainer } from "@/components/screen-container";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { ELAKA_COLORS } from "@/shared/elaka";

export default function LegalScreen() {
  const router = useRouter();

  return (
    <ScreenContainer edges={["top", "bottom", "left", "right"]}>
      <View style={styles.topBar}>
        <Pressable onPress={() => router.back()} style={styles.backBtn}>
          <IconSymbol name="chevron.left" size={24} color={ELAKA_COLORS.ink} />
          <Text style={styles.backText}>Back</Text>
        </Pressable>
        <Text style={styles.headerTitle}>Privacy, Terms & Safety</Text>
        <View style={{ width: 50 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>1. Privacy Policy & Data Safety</Text>
          <Text style={styles.body}>
            Elaka (এলাকা) collects only the minimum data needed to run a trusted hyper-local
            marketplace in Bangladesh: your verified Bangladeshi mobile number (for once-per-device
            anti-spam identity), your chosen display name, your selected up to 2 nearby
            neighborhoods, and the listings, community posts, or messages you choose to publish.
          </Text>
          <Text style={styles.body}>
            Your full phone number is never shown publicly to other users. All data is encrypted in
            transit over HTTPS. We never sell your personal information to third-party brokers.
          </Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>2. Account & Data Deletion (Google Play Policy)</Text>
          <Text style={styles.body}>
            You can permanently delete your Elaka account and all associated listings, saved items,
            community posts, comments, chats, and device binding anytime from My Elaka → Delete
            Account & Unbind This Device. Deletion takes effect immediately.
          </Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>3. Neighborhood Meetup Safety (Bangladesh)</Text>
          <Text style={styles.body}>
            Meet in bright public landmarks (e.g., Dhanmondi Lake walkway, Metro gates, main market
            entrances) during daytime. Always inspect electronics, IMEI numbers, and appliances
            before handing over Cash, bKash, or Nagad. Never send advance booking fees to unknown
            accounts.
          </Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>4. Community & Marketplace Terms</Text>
          <Text style={styles.body}>
            Elaka is strictly for real neighbors — each device is limited to one verified phone
            number. Commercial bulk spam, counterfeit goods, illegal items, harassment, or
            fraudulent listings are prohibited and will result in permanent removal.
          </Text>
        </View>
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
  section: {
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    gap: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: ELAKA_COLORS.skyBlueDark,
  },
  body: {
    fontSize: 14,
    lineHeight: 21,
    color: ELAKA_COLORS.inkSecondary,
  },
});
