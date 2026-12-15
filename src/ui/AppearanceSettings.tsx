import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ThemeMode } from "../appearance.ts";
import { themedStyles } from "./AppTheme.tsx";

export function AppearanceSettings({
  value,
  disabled,
  onChange,
}: {
  value: ThemeMode;
  disabled: boolean;
  onChange(mode: ThemeMode): void;
}) {
  const { colors, styles } = useStyles();
  return (
    <View style={styles.root}>
      <Text style={styles.heading}>外观</Text>
      <View style={styles.row}>
        {(
          [
            { id: "system", label: "跟随系统" },
            { id: "light", label: "浅色" },
            { id: "dark", label: "深色" },
          ] as const
        ).map((option) => (
          <Pressable
            key={option.id}
            accessibilityRole="button"
            accessibilityState={{ selected: value === option.id, disabled }}
            disabled={disabled}
            onPress={() => onChange(option.id)}
            style={({ pressed }) => [
              styles.option,
              value === option.id && { borderColor: colors.accent },
              pressed && { opacity: 0.65 },
            ]}
          >
            <Text
              style={[
                styles.sample,
                option.id === "light"
                  ? { backgroundColor: "#f5f5f2", color: "#1d241b" }
                  : option.id === "dark"
                    ? { backgroundColor: "#0c0e10", color: "#f2f1ed" }
                    : { backgroundColor: colors.input, color: colors.ink },
              ]}
            >
              Aa
            </Text>
            <Text style={styles.label}>
              {option.label}
              {value === option.id ? " ✓" : ""}
            </Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.hint}>
        会话中的“配色”可以单独设置背景和文字，列表也会显示对应颜色。
      </Text>
    </View>
  );
}
const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    root: { gap: 12 },
    heading: { color: colors.ink, fontSize: 22, fontWeight: "600" },
    row: { flexDirection: "row", gap: 8 },
    option: {
      flex: 1,
      padding: 8,
      gap: 8,
      borderWidth: 2,
      borderColor: colors.line,
      borderRadius: 12,
    },
    sample: {
      minHeight: 56,
      textAlign: "center",
      textAlignVertical: "center",
      lineHeight: 56,
      borderRadius: 4,
      fontSize: 24,
      fontWeight: "600",
    },
    label: {
      color: colors.ink,
      fontSize: 12,
      textAlign: "center",
      paddingVertical: 4,
    },
    hint: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  }),
);
