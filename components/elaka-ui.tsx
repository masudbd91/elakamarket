import React from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { IconSymbol } from "@/components/ui/icon-symbol";
import { ELAKA_COLORS, formatTrustScore, getTrustTier } from "@/shared/elaka";
import type { ElakaUserProfile } from "@/lib/elaka-context";
import type { NeighborhoodScope } from "@/lib/elaka-query";

export function AvatarCircle({
  name,
  color,
  size = 40,
}: {
  name: string;
  color?: string;
  size?: number;
}) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: color || ELAKA_COLORS.skyBlue,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text
        style={{
          color: "#FFFFFF",
          fontWeight: "700",
          fontSize: Math.round(size * 0.38),
        }}
      >
        {initials || "E"}
      </Text>
    </View>
  );
}

export function TrustMeter({
  tenths,
  compact = false,
}: {
  tenths: number;
  compact?: boolean;
}) {
  const tier = getTrustTier(tenths);
  return (
    <View style={compact ? styles.trustCompact : styles.trustCard}>
      <View style={styles.trustHeaderRow}>
        <View style={styles.trustLabelGroup}>
          <Text style={styles.trustTitle}>
            {compact ? "ভরসা" : "Elaka Trust Meter · ভরসা স্কোর"}
          </Text>
          {!compact && <Text style={styles.trustSub}>{tier.bnLabel} · {tier.label}</Text>}
        </View>
        <Text style={[styles.trustValue, { color: tier.color }]}>
          {formatTrustScore(tenths)}
        </Text>
      </View>
      <View style={styles.trustTrack}>
        <View
          style={[
            styles.trustFill,
            {
              width: `${Math.round(tier.progress * 100)}%`,
              backgroundColor: tier.color,
            },
          ]}
        />
      </View>
    </View>
  );
}

export function StatusBadge({
  status,
  isFree,
}: {
  status: "available" | "reserved" | "sold";
  isFree?: boolean;
}) {
  if (status === "sold") {
    return (
      <View style={[styles.badge, { backgroundColor: "#E2E8F0" }]}>
        <Text style={[styles.badgeText, { color: "#475569" }]}>Sold · বিক্রি</Text>
      </View>
    );
  }
  if (status === "reserved") {
    return (
      <View style={[styles.badge, { backgroundColor: ELAKA_COLORS.warningSoft }]}>
        <Text style={[styles.badgeText, { color: ELAKA_COLORS.warning }]}>Reserved · বুকড</Text>
      </View>
    );
  }
  if (isFree) {
    return (
      <View style={[styles.badge, { backgroundColor: ELAKA_COLORS.scarletRedSoft }]}>
        <Text style={[styles.badgeText, { color: ELAKA_COLORS.scarletRed }]}>ফ্রি · Free</Text>
      </View>
    );
  }
  return null;
}

export function NeighborhoodBar({
  user,
  onOpenNeighborhoods,
  onCycleScope,
  scopeOverride,
  rightSlot,
}: {
  user: ElakaUserProfile;
  onOpenNeighborhoods: () => void;
  onCycleScope?: () => void;
  scopeOverride?: NeighborhoodScope;
  rightSlot?: React.ReactNode;
}) {
  const primary = user.primaryNeighborhood;
  const secondary = user.secondaryNeighborhood;
  const activeScope = scopeOverride ?? user.activeScope;

  const activeLabel =
    activeScope === "secondary" && secondary
      ? secondary.nameEn
      : activeScope === "both" && secondary
        ? `${primary?.nameEn ?? "Dhaka"} + 1`
        : primary?.nameEn ?? "Select Area";

  const activeSub =
    activeScope === "both" && secondary
      ? `${primary?.nameBn ?? ""} · ${secondary.nameBn}`
      : activeScope === "secondary" && secondary
        ? secondary.nameBn
        : primary?.nameBn ?? "";

  return (
    <View style={styles.nbBar}>
      <View style={styles.nbLeft}>
        <Pressable
          onPress={onOpenNeighborhoods}
          style={({ pressed }) => [styles.nbPill, pressed && { opacity: 0.78 }]}
        >
          <IconSymbol name="mappin.and.ellipse" size={18} color={ELAKA_COLORS.scarletRed} />
          <View>
            <View style={styles.nbTitleRow}>
              <Text style={styles.nbTitle} numberOfLines={1}>
                {activeLabel}
              </Text>
              <IconSymbol name="chevron.down" size={18} color={ELAKA_COLORS.ink} />
            </View>
            {Boolean(activeSub) && (
              <Text style={styles.nbSub} numberOfLines={1}>
                {activeSub}
              </Text>
            )}
          </View>
        </Pressable>

        {secondary && onCycleScope ? (
          <Pressable
            onPress={onCycleScope}
            style={({ pressed }) => [styles.scopeChip, pressed && { opacity: 0.8 }]}
          >
            <Text style={styles.scopeChipText}>
              {activeScope === "both"
                ? "2 Areas"
                : activeScope === "primary"
                  ? "Area 1"
                  : "Area 2"}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {rightSlot ? <View style={styles.nbRight}>{rightSlot}</View> : null}
    </View>
  );
}

export function ConfirmModal({
  visible,
  title,
  message,
  confirmLabel = "Confirm",
  destructive = false,
  loading = false,
  onCancel,
  onConfirm,
}: {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>{title}</Text>
          <Text style={styles.modalMessage}>{message}</Text>
          <View style={styles.modalActions}>
            <Pressable
              onPress={onCancel}
              disabled={loading}
              style={({ pressed }) => [
                styles.modalBtn,
                styles.modalCancelBtn,
                pressed && { opacity: 0.75 },
              ]}
            >
              <Text style={styles.modalCancelText}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={onConfirm}
              disabled={loading}
              style={({ pressed }) => [
                styles.modalBtn,
                {
                  backgroundColor: destructive
                    ? ELAKA_COLORS.scarletRed
                    : ELAKA_COLORS.skyBlue,
                },
                pressed && { opacity: 0.82 },
              ]}
            >
              <Text style={styles.modalConfirmText}>
                {loading ? "Working..." : confirmLabel}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  trustCard: {
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
    gap: 8,
  },
  trustCompact: {
    minWidth: 108,
    gap: 4,
  },
  trustHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  trustLabelGroup: {
    gap: 2,
  },
  trustTitle: {
    fontSize: 12,
    fontWeight: "600",
    color: ELAKA_COLORS.muted,
  },
  trustSub: {
    fontSize: 12,
    color: ELAKA_COLORS.inkSecondary,
    fontWeight: "500",
  },
  trustValue: {
    fontSize: 17,
    fontWeight: "800",
  },
  trustTrack: {
    height: 7,
    borderRadius: 99,
    backgroundColor: "#E2E8F0",
    overflow: "hidden",
  },
  trustFill: {
    height: "100%",
    borderRadius: 99,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    alignSelf: "flex-start",
  },
  badgeText: {
    fontSize: 11,
    fontWeight: "700",
  },
  nbBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderBottomWidth: 1,
    borderBottomColor: ELAKA_COLORS.border,
    gap: 8,
  },
  nbLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  nbPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 4,
    paddingRight: 8,
    maxWidth: "75%",
  },
  nbTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  nbTitle: {
    fontSize: 17,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  nbSub: {
    fontSize: 11,
    color: ELAKA_COLORS.muted,
    marginTop: -1,
  },
  scopeChip: {
    backgroundColor: ELAKA_COLORS.skyBlueSoft,
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  scopeChipText: {
    color: ELAKA_COLORS.skyBlueDark,
    fontSize: 11,
    fontWeight: "700",
  },
  nbRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.52)",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  modalCard: {
    width: "100%",
    maxWidth: 380,
    backgroundColor: ELAKA_COLORS.cardWhite,
    borderRadius: 18,
    padding: 20,
    gap: 12,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: "800",
    color: ELAKA_COLORS.ink,
  },
  modalMessage: {
    fontSize: 14,
    lineHeight: 20,
    color: ELAKA_COLORS.inkSecondary,
  },
  modalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 10,
    marginTop: 6,
  },
  modalBtn: {
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 10,
    minWidth: 92,
    alignItems: "center",
  },
  modalCancelBtn: {
    backgroundColor: ELAKA_COLORS.cloudWhite,
    borderWidth: 1,
    borderColor: ELAKA_COLORS.border,
  },
  modalCancelText: {
    color: ELAKA_COLORS.inkSecondary,
    fontWeight: "700",
    fontSize: 14,
  },
  modalConfirmText: {
    color: "#FFFFFF",
    fontWeight: "700",
    fontSize: 14,
  },
});
