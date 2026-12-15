import { Pressable, StyleSheet, Text, View } from "react-native";
import type { HerdrAgent } from "../herdr/contracts.ts";
import { themedStyles } from "./AppTheme.tsx";
import { statusLabels } from "./theme.ts";

export const statusTitles = {
  ...statusLabels,
  unknown: "其他终端",
};
export type StatusFilter = "all" | HerdrAgent["agent_status"];
export type StatusCounts = Record<HerdrAgent["agent_status"], number>;
const columns = ["blocked", "working", "done", "idle"] as const;

export function StatusBoard({
  counts,
  value,
  onChange,
}: {
  counts: StatusCounts;
  value: StatusFilter;
  onChange(value: StatusFilter): void;
}) {
  const { colors, styles } = useStyles();
  return (
    <View style={styles.root}>
      <View style={styles.columns}>
        {columns.map((status) => (
          <Pressable
            key={status}
            accessibilityRole="button"
            accessibilityLabel={`${statusTitles[status]}，${counts[status]} 个会话`}
            accessibilityState={{ selected: value === status }}
            onPress={() => onChange(value === status ? "all" : status)}
            style={({ pressed }) => [
              styles.column,
              value === status && styles.active,
              pressed && styles.pressed,
              {
                borderBottomColor:
                  value === status ? colors[status] : colors.line,
              },
            ]}
          >
            <Text
              maxFontSizeMultiplier={1.25}
              style={[styles.number, { color: colors[status] }]}
            >
              {counts[status]}
            </Text>
            <Text
              maxFontSizeMultiplier={1.25}
              style={[styles.label, value === status && { color: colors.ink }]}
            >
              {statusTitles[status]}
            </Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.options}>
        {(["all", "unknown"] as const).map((status) => (
          <Pressable
            key={status}
            accessibilityRole="button"
            accessibilityState={{ selected: value === status }}
            onPress={() => onChange(status)}
            style={[styles.option, value === status && styles.optionActive]}
          >
            <Text
              style={[
                styles.optionLabel,
                value === status && { color: colors.ink },
              ]}
            >
              {status === "all"
                ? `全部 ${Object.values(counts).reduce((sum, n) => sum + n, 0)}`
                : `其他终端 ${counts.unknown}`}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    root: { gap: 4, paddingHorizontal: 20, paddingTop: 12 },
    columns: { flexDirection: "row", gap: 8 },
    column: {
      flex: 1,
      minWidth: 0,
      minHeight: 72,
      paddingVertical: 10,
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      backgroundColor: colors.panel,
      borderRadius: 8,
      borderBottomWidth: 2,
    },
    active: { backgroundColor: colors.input },
    pressed: { opacity: 0.65 },
    number: {
      fontSize: 26,
      lineHeight: 30,
      fontWeight: "600",
      fontVariant: ["tabular-nums"],
    },
    label: { fontSize: 12, fontWeight: "500", color: colors.secondary },
    options: { flexDirection: "row", gap: 8 },
    option: {
      minHeight: 44,
      justifyContent: "center",
      paddingHorizontal: 12,
      borderRadius: 8,
    },
    optionActive: { backgroundColor: colors.panel },
    optionLabel: { fontSize: 12, color: colors.muted },
  }),
);
