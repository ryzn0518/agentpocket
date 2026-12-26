import { SwipeModal } from "./BackSwipeArea.tsx";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { slashCommands } from "./composer.ts";
import { themedStyles } from "./AppTheme.tsx";

export function CommandSheet({
  enabled,
  onClose,
  onCommand,
  onKeys,
}: {
  enabled: boolean;
  onClose(): void;
  onCommand(command: string): void;
  onKeys(): void;
}) {
  const { styles } = useStyles();
  return (
    <SwipeModal
      visible
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="关闭操作面板"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <SafeAreaView
          edges={["bottom"]}
          accessibilityViewIsModal
          style={styles.sheet}
        >
          <View style={styles.heading}>
            <Text accessibilityRole="header" style={styles.title}>
              会话操作
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={onClose}
              style={styles.close}
            >
              <Text style={styles.link}>完成</Text>
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled">
            <Text style={styles.hint}>
              {enabled
                ? "选择操作即可打开，输入草稿会保留。"
                : "当前会话暂不可执行命令，输入草稿会保留。"}
            </Text>
            {slashCommands.map((item) => (
              <Pressable
                key={item.command}
                accessibilityRole="button"
                accessibilityState={{ disabled: !enabled }}
                disabled={!enabled}
                onPress={() => onCommand(item.command)}
                style={({ pressed }) => [
                  styles.item,
                  !enabled && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.body}>
                  <Text style={styles.label}>{item.label}</Text>
                  <Text style={styles.detail}>{item.detail}</Text>
                </View>
                <Text style={styles.link}>打开 ›</Text>
              </Pressable>
            ))}
            <Pressable
              accessibilityRole="button"
              onPress={onKeys}
              style={styles.item}
            >
              <View style={styles.body}>
                <Text style={styles.label}>终端按键</Text>
                <Text style={styles.detail}>
                  方向键、Esc、Tab、中断与文字输入
                </Text>
              </View>
              <Text style={styles.link}>展开 ›</Text>
            </Pressable>
          </ScrollView>
        </SafeAreaView>
      </View>
    </SwipeModal>
  );
}
const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: "rgba(0,0,0,0.45)",
    },
    sheet: {
      maxHeight: "82%",
      paddingHorizontal: 20,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
      backgroundColor: colors.sessionDock,
    },
    heading: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
    title: { fontSize: 18, fontWeight: "600", color: colors.sessionText },
    close: {
      minHeight: 52,
      minWidth: 44,
      alignItems: "flex-end",
      justifyContent: "center",
    },
    link: { color: colors.sessionAccent, fontSize: 13, fontWeight: "600" },
    hint: {
      color: colors.sessionMeta,
      fontSize: 12,
      lineHeight: 18,
      paddingBottom: 8,
    },
    item: {
      minHeight: 68,
      paddingVertical: 12,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.sessionLine,
    },
    body: { flex: 1, gap: 4 },
    label: { color: colors.sessionText, fontSize: 15, fontWeight: "500" },
    detail: { color: colors.sessionMeta, fontSize: 12, lineHeight: 18 },
    disabled: { opacity: 0.45 },
    pressed: { opacity: 0.65 },
  }),
);
