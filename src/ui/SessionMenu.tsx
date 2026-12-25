import { SwipeModal } from "./BackSwipeArea.tsx";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { themedStyles } from "./AppTheme.tsx";
export function SessionMenu({
  onClose,
  items,
  fontSize,
  onFont,
}: {
  onClose(): void;
  items: {
    label: string;
    detail?: string;
    disabled?: boolean;
    onPress(): void;
  }[];
  fontSize: number;
  onFont(delta: number): void;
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
          accessibilityLabel="关闭会话操作"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <SafeAreaView
          edges={["bottom"]}
          accessibilityViewIsModal
          style={styles.sheet}
        >
          <View style={styles.heading}>
            <Text style={styles.title}>会话操作</Text>
            <Pressable
              accessibilityRole="button"
              onPress={onClose}
              style={styles.close}
            >
              <Text style={styles.link}>完成</Text>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.content}>
            <View style={styles.font}>
              <Text style={styles.label}>终端字号</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="减小终端字号"
                disabled={fontSize <= 10}
                onPress={() => onFont(-1)}
                style={styles.fontButton}
              >
                <Text style={styles.link}>A−</Text>
              </Pressable>
              <Text style={styles.label}>{fontSize}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="增大终端字号"
                disabled={fontSize >= 22}
                onPress={() => onFont(1)}
                style={styles.fontButton}
              >
                <Text style={styles.link}>A＋</Text>
              </Pressable>
            </View>
            {items.map((item) => (
              <Pressable
                key={item.label}
                accessibilityRole="button"
                accessibilityState={{ disabled: item.disabled }}
                disabled={item.disabled}
                onPress={() => {
                  onClose();
                  item.onPress();
                }}
                style={({ pressed }) => [
                  styles.item,
                  item.disabled && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.itemBody}>
                  <Text style={styles.label}>{item.label}</Text>
                  {item.detail ? (
                    <Text style={styles.detail}>{item.detail}</Text>
                  ) : null}
                </View>
                <Text style={styles.chevron}>›</Text>
              </Pressable>
            ))}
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
      backgroundColor: colors.panel,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
    },
    heading: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingLeft: 20,
      paddingRight: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    title: { fontSize: 19, fontWeight: "600", color: colors.ink },
    close: {
      minHeight: 52,
      minWidth: 64,
      justifyContent: "center",
      alignItems: "center",
    },
    link: { fontSize: 15, color: colors.accent, fontWeight: "600" },
    content: { paddingHorizontal: 20, paddingBottom: 16 },
    font: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
      paddingVertical: 8,
    },
    fontButton: {
      minWidth: 48,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.input,
      borderRadius: 8,
    },
    label: { fontSize: 15, color: colors.ink, fontWeight: "500" },
    item: {
      minHeight: 56,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
    },
    itemBody: { flex: 1, gap: 4 },
    detail: { fontSize: 12, lineHeight: 17, color: colors.secondary },
    chevron: { fontSize: 22, color: colors.muted },
    disabled: { opacity: 0.4 },
    pressed: { opacity: 0.65 },
  }),
);
