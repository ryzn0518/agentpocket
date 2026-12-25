import { type ComponentRef, useEffect, useRef } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { HerdrAgent } from "../herdr/contracts.ts";
import { boardOrder } from "../herdr/presentation.ts";
import { themedStyles } from "./AppTheme.tsx";
import { statusLabels } from "./theme.ts";

export const statusTitles = {
  ...statusLabels,
  blocked: "待处理",
  unknown: "其他终端",
};
export type StatusFilter = "all" | HerdrAgent["agent_status"];
export type StatusCounts = Record<HerdrAgent["agent_status"], number>;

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
  const strip = useRef<ComponentRef<typeof ScrollView>>(null);
  useEffect(() => {
    if (value === "all") strip.current?.scrollTo({ x: 0, animated: false });
  }, [value]);
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  return (
    <View style={styles.root}>
      <ScrollView
        ref={strip}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.tabs}
      >
        {(["all", ...boardOrder] as const).map((status) => {
          const label = status === "all" ? "全部" : statusTitles[status];
          const count = status === "all" ? total : counts[status];
          const selected = value === status;
          return (
            <Pressable
              key={status}
              accessibilityRole="tab"
              accessibilityLabel={`${label}，${count} 个会话`}
              accessibilityState={{ selected }}
              onPress={() => onChange(selected ? "all" : status)}
              style={({ pressed }) => [
                styles.tab,
                selected && styles.selected,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.label, selected && styles.active]}>
                {label}
              </Text>
              <Text
                style={[
                  styles.count,
                  selected && styles.active,
                  status === "blocked" &&
                    count > 0 && { color: colors.blocked },
                ]}
              >
                {count}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}
const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    root: {
      borderBottomColor: colors.line,
      borderBottomWidth: StyleSheet.hairlineWidth,
    },
    tabs: { paddingHorizontal: 20, gap: 22 },
    tab: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 5,
      minHeight: 44,
      minWidth: 44,
      borderBottomWidth: 2,
      borderBottomColor: "transparent",
    },
    selected: { borderBottomColor: colors.accent },
    label: { fontSize: 14, color: colors.secondary, fontWeight: "500" },
    count: {
      fontSize: 13,
      color: colors.muted,
      fontVariant: ["tabular-nums"],
      fontWeight: "500",
    },
    active: { color: colors.accent, fontWeight: "700" },
    pressed: { opacity: 0.6 },
  }),
);
