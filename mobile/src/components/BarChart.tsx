import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors } from "@/theme";
import type { IndicatorBreakdownItem } from "@/types/analytics";

type BarChartProps = {
  title: string;
  items: IndicatorBreakdownItem[];
  emptyText: string;
};

export function BarChart({ title, items, emptyText }: BarChartProps) {
  const maximum = Math.max(...items.map((item) => item.total), 0);

  return (
    <View style={styles.card}>
      <Text style={styles.title}>{title}</Text>
      {items.length === 0 ? (
        <Text style={styles.empty}>{emptyText}</Text>
      ) : (
        <View style={styles.list}>
          {items.map((item) => (
            <View key={item.label} style={styles.row}>
              <View style={styles.labelRow}>
                <Text style={styles.label} numberOfLines={1}>
                  {item.label}
                </Text>
                <Text style={styles.value}>{item.total}</Text>
              </View>
              <View
                style={styles.track}
                accessibilityLabel={`${item.label}: ${item.total}`}
              >
                <View
                  style={[
                    styles.bar,
                    {
                      width: `${maximum ? Math.max((item.total / maximum) * 100, 3) : 0}%`,
                    },
                  ]}
                />
              </View>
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
  list: { gap: 14 },
  row: { gap: 7 },
  labelRow: { alignItems: "center", flexDirection: "row", gap: 12 },
  label: { color: colors.ink, flex: 1, fontSize: 14 },
  value: { color: colors.ink, fontSize: 14, fontWeight: "700" },
  track: {
    backgroundColor: colors.primaryLight,
    borderRadius: 8,
    height: 10,
    overflow: "hidden",
  },
  bar: { backgroundColor: colors.primary, borderRadius: 8, height: "100%" },
});
