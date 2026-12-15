import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { themedStyles } from "./AppTheme.tsx";

export function InteractionPanel({
  title,
  hint,
  manual,
  onManual,
  children,
  actions,
}: {
  title: string;
  hint: string;
  manual: boolean;
  onManual(): void;
  children: ReactNode;
  actions?: ReactNode;
}) {
  const { styles } = useStyles();
  return (
    <View style={styles.root}>
      <View style={styles.heading}>
        <View style={styles.body}>
          <Text accessibilityRole="header" style={styles.title}>
            {title}
          </Text>
          {!manual && (
            <Text accessibilityLiveRegion="polite" style={styles.hint}>
              {hint}
            </Text>
          )}
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={onManual}
          style={styles.manual}
        >
          <Text style={styles.link}>
            {manual ? "返回操作面板" : "终端操作"}
          </Text>
        </Pressable>
      </View>
      {!manual && (
        <>
          <View style={styles.content}>{children}</View>
          {actions ? <View style={styles.actions}>{actions}</View> : null}
        </>
      )}
    </View>
  );
}

export function InteractionOption({
  label,
  description,
  selected,
  immediate = false,
  checked,
  disabled,
  onPress,
}: {
  label: string;
  description?: string;
  selected: boolean;
  immediate?: boolean;
  checked?: boolean;
  disabled: boolean;
  onPress(): void;
}) {
  const { styles } = useStyles();
  return (
    <Pressable
      accessibilityRole={
        immediate ? "button" : checked === undefined ? "radio" : "checkbox"
      }
      accessibilityHint={immediate ? "点按后立即提交" : undefined}
      accessibilityLabel={[
        label,
        description,
        checked === undefined ? "" : checked ? "已勾选" : "未勾选",
        checked !== undefined && selected ? "当前位置" : "",
      ]
        .filter(Boolean)
        .join("，")}
      accessibilityState={{
        selected,
        checked: immediate ? undefined : (checked ?? selected),
        disabled,
      }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.option,
        selected && styles.selected,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      {!immediate && (
        <Text style={styles.indicator}>
          {checked === undefined ? (selected ? "●" : "○") : checked ? "☑" : "☐"}
        </Text>
      )}
      <View style={styles.body}>
        <Text style={styles.label}>{label}</Text>
        {!!description && <Text style={styles.hint}>{description}</Text>}
      </View>
      {immediate && <Text style={styles.link}>{selected ? "✓" : "→"}</Text>}
    </Pressable>
  );
}

export function InteractionAction({
  label,
  disabled,
  primary = false,
  onPress,
}: {
  label: string;
  disabled: boolean;
  primary?: boolean;
  onPress(): void;
}) {
  const { styles } = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.action,
        primary && styles.primary,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.actionText, primary && styles.primaryText]}>
        {label}
      </Text>
    </Pressable>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    root: { gap: 8, paddingHorizontal: 4 },
    heading: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
    },
    title: {
      fontSize: 15,
      fontWeight: "600",
      color: colors.sessionText,
    },
    manual: { minHeight: 44, justifyContent: "center" },
    link: { color: colors.sessionAccent, fontSize: 12, fontWeight: "600" },
    hint: { color: colors.sessionMeta, fontSize: 12, lineHeight: 18 },
    content: { gap: 6 },
    option: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
      minHeight: 44,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.sessionLine,
      backgroundColor: colors.sessionField,
    },
    selected: { borderColor: colors.sessionAccent },
    indicator: { color: colors.sessionAccent, fontSize: 18 },
    body: { flex: 1, gap: 4 },
    label: {
      fontSize: 14,
      lineHeight: 20,
      fontWeight: "500",
      color: colors.sessionText,
    },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    action: {
      minHeight: 44,
      justifyContent: "center",
      paddingHorizontal: 12,
      borderRadius: 9,
      backgroundColor: colors.sessionField,
    },
    actionText: {
      color: colors.sessionAccent,
      fontSize: 13,
      fontWeight: "600",
    },
    primary: { backgroundColor: colors.sessionAccent },
    primaryText: { color: colors.sessionField },
    disabled: { opacity: 0.45 },
    pressed: { opacity: 0.65 },
  }),
);
