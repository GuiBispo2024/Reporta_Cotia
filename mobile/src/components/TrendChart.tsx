import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors } from "@/theme";
import type { PublicIndicators } from "@/types/analytics";

function formatMonth(period: string): string {
  const date = new Date(`${period}-01T00:00:00.000Z`);
  return new Intl.DateTimeFormat("pt-BR", {
    month: "short",
    timeZone: "UTC",
  })
    .format(date)
    .replace(".", "");
}

export function TrendChart({
  items,
}: {
  items: PublicIndicators["trend"];
}) {
  const recent = items.slice(-6);
  const maximum = Math.max(...recent.map((item) => item.total), 0);

  return (
    <View style={styles.card}>
      <Text style={styles.title}>Evolução mensal</Text>
      {recent.length === 0 ? (
        <Text style={styles.empty}>Sem dados mensais neste período.</Text>
      ) : (
        <View style={styles.chart} accessibilityRole="image">
          {recent.map((item) => (
            <View key={item.period} style={styles.column}>
              <Text style={styles.value}>{item.total}</Text>
              <View style={styles.barSpace}>
                <View
                  style={[
                    styles.bar,
                    {
                      height: `${maximum ? Math.max((item.total / maximum) * 100, 4) : 4}%`,
                    },
                  ]}
                />
              </View>
              <Text style={styles.month}>{formatMonth(item.period)}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 14,
  },
  title: { color: colors.ink, fontSize: 17, fontWeight: "700" },
  empty: { color: colors.muted, fontSize: 14 },
  chart: { flexDirection: "row", height: 160, justifyContent: "space-around" },
  column: { alignItems: "center", flex: 1, gap: 5 },
  value: { color: colors.ink, fontSize: 12, fontWeight: "600" },
  barSpace: {
    alignItems: "center",
    flex: 1,
    justifyContent: "flex-end",
    width: "100%",
  },
  bar: {
    backgroundColor: colors.primary,
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
    minHeight: 3,
    width: "48%",
  },
  month: { color: colors.muted, fontSize: 11 },
});
