import React from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { ScreenContainer } from "@/components/screen-container";
import { AvatarCircle } from "@/components/elaka-ui";
import { trpc } from "@/lib/trpc";
import { ELAKA_COLORS } from "@/shared/elaka";

export default function AdminReportsScreen() {
  const reportsQuery = trpc.admin.reports.list.useQuery({ page: 1, limit: 50 });
  const updateStatus = trpc.admin.reports.updateStatus.useMutation({
    onSuccess: () => void reportsQuery.refetch(),
    onError: (error) => Alert.alert("Could not update report", error.message),
  });

  if (reportsQuery.isLoading) {
    return (
      <ScreenContainer>
        <View style={styles.center}><ActivityIndicator color={ELAKA_COLORS.skyBlue} /></View>
      </ScreenContainer>
    );
  }

  if (reportsQuery.isError) {
    return (
      <ScreenContainer>
        <View style={styles.center}>
          <Text style={styles.title}>Admin access required</Text>
          <Text style={styles.subtitle}>{reportsQuery.error.message}</Text>
        </View>
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Moderation Queue</Text>
        <Text style={styles.subtitle}>Review open and in-progress Elaka safety reports.</Text>
        {(reportsQuery.data?.reports ?? []).length === 0 ? (
          <View style={styles.empty}><Text style={styles.emptyText}>No open reports.</Text></View>
        ) : (
          reportsQuery.data?.reports.map((report) => (
            <View key={report.id} style={styles.card}>
              <View style={styles.cardHeader}>
                {report.reporter ? <AvatarCircle name={report.reporter.displayName} color={report.reporter.avatarColor} size={38} /> : null}
                <View style={{ flex: 1 }}>
                  <Text style={styles.reportTitle}>{report.targetType} report · {report.reason}</Text>
                  <Text style={styles.meta}>{report.reporter?.publicUserId ?? "Unknown reporter"} · {new Date(report.createdAt).toLocaleString()}</Text>
                </View>
                <Text style={styles.status}>{report.status}</Text>
              </View>
              <Text style={styles.target}>Target ID: {report.targetId}</Text>
              <View style={styles.actions}>
                <StatusButton label="Reviewing" onPress={() => updateStatus.mutate({ reportId: report.id, status: "reviewing" })} />
                <StatusButton label="Resolve" onPress={() => updateStatus.mutate({ reportId: report.id, status: "resolved" })} primary />
                <StatusButton label="Dismiss" onPress={() => updateStatus.mutate({ reportId: report.id, status: "dismissed" })} />
              </View>
            </View>
          ))
        )}
      </ScrollView>
    </ScreenContainer>
  );
}

function StatusButton({ label, onPress, primary = false }: { label: string; onPress: () => void; primary?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.button, primary && styles.primaryButton, pressed && { opacity: 0.8 }]}>
      <Text style={[styles.buttonText, primary && styles.primaryButtonText]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  content: { padding: 18, gap: 12 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 8 },
  title: { fontSize: 22, fontWeight: "900", color: ELAKA_COLORS.ink },
  subtitle: { fontSize: 13, lineHeight: 19, color: ELAKA_COLORS.muted },
  empty: { padding: 24, borderRadius: 14, backgroundColor: ELAKA_COLORS.cardWhite, borderWidth: 1, borderColor: ELAKA_COLORS.border },
  emptyText: { color: ELAKA_COLORS.muted, fontWeight: "700" },
  card: { padding: 13, gap: 9, borderRadius: 14, backgroundColor: ELAKA_COLORS.cardWhite, borderWidth: 1, borderColor: ELAKA_COLORS.border },
  cardHeader: { flexDirection: "row", alignItems: "center", gap: 9 },
  reportTitle: { fontSize: 13.5, fontWeight: "800", color: ELAKA_COLORS.ink, textTransform: "capitalize" },
  meta: { marginTop: 2, fontSize: 11, color: ELAKA_COLORS.muted },
  status: { fontSize: 10.5, fontWeight: "800", color: ELAKA_COLORS.skyBlueDark, textTransform: "uppercase" },
  target: { fontSize: 12, color: ELAKA_COLORS.inkSecondary },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  button: { minHeight: 40, paddingHorizontal: 11, borderRadius: 9, borderWidth: 1, borderColor: ELAKA_COLORS.border, alignItems: "center", justifyContent: "center" },
  primaryButton: { backgroundColor: ELAKA_COLORS.skyBlue, borderColor: ELAKA_COLORS.skyBlue },
  buttonText: { fontSize: 11.5, fontWeight: "800", color: ELAKA_COLORS.inkSecondary },
  primaryButtonText: { color: "#FFFFFF" },
});
