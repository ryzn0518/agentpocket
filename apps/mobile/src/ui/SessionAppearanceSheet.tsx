import { SwipeModal } from "./BackSwipeArea.tsx";
import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  normalizeHex,
  sessionColors,
  terminalPalette,
  type SessionAppearance,
} from "../appearance.ts";
import { themedStyles } from "./AppTheme.tsx";
import { TerminalOutput } from "./TerminalOutput.tsx";

export function SessionAppearanceSheet({
  title,
  appearance,
  onChange,
  onClose,
}: {
  title: string;
  appearance?: SessionAppearance;
  onChange(value: SessionAppearance): void;
  onClose(): void;
}) {
  const { colors, scheme, styles } = useStyles();
  const [background, setBackground] = useState(appearance?.background ?? "");
  const [foreground, setForeground] = useState(appearance?.foreground ?? "");
  const [error, setError] = useState<string | null>(null);
  const preview: SessionAppearance = {
    preset: appearance?.preset ?? "default",
    ...(normalizeHex(background)
      ? { background: normalizeHex(background)! }
      : {}),
    ...(normalizeHex(foreground)
      ? { foreground: normalizeHex(foreground)! }
      : {}),
  };
  const reset = () => {
    setBackground("");
    setForeground("");
    setError(null);
    onChange({ preset: "default" });
  };
  return (
    <SwipeModal
      visible
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="关闭会话配色"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <SafeAreaView
          edges={["bottom"]}
          accessibilityViewIsModal
          style={styles.sheet}
        >
          <View style={styles.header}>
            <Text style={styles.heading}>会话配色</Text>
            <Pressable
              accessibilityRole="button"
              onPress={onClose}
              style={styles.button}
            >
              <Text style={styles.buttonText}>完成</Text>
            </Pressable>
          </View>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.content}
          >
            <Text numberOfLines={1} style={styles.subtitle}>
              {title}
            </Text>
            <View style={styles.preview}>
              <TerminalOutput
                text={
                  "$ agentpocket\n\x1b[1;32m✓ 会话已连接\x1b[0m\n\x1b[33m› 选择当前选项\x1b[0m\n普通文字 · Aa 0123456789"
                }
                fontSize={13}
                appearance={preview}
              />
            </View>
            <View style={styles.presets}>
              {sessionColors.map((preset) => {
                const palette = terminalPalette(scheme, { preset: preset.id });
                const selected =
                  (appearance?.preset === preset.id &&
                    !appearance.background &&
                    !appearance.foreground) ||
                  (!appearance && preset.id === "default");
                return (
                  <Pressable
                    key={preset.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      setBackground("");
                      setForeground("");
                      setError(null);
                      onChange({ preset: preset.id });
                    }}
                    style={[
                      styles.preset,
                      {
                        backgroundColor: palette.background,
                        borderColor: selected ? palette.accent : colors.line,
                      },
                    ]}
                  >
                    <Text
                      style={{ color: palette.foreground, fontWeight: "500" }}
                    >
                      {preset.label}
                      {selected ? " ✓" : ""}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.label}>背景色（留空使用预设）</Text>
            <TextInput
              accessibilityLabel="自定义会话背景色"
              value={background}
              onChangeText={setBackground}
              placeholder="#102136"
              maxLength={7}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardAppearance={scheme}
              placeholderTextColor={colors.muted}
              style={styles.input}
            />
            <Text style={styles.label}>文字色（留空自动适配）</Text>
            <TextInput
              accessibilityLabel="自定义会话文字色"
              value={foreground}
              onChangeText={setForeground}
              placeholder="自动"
              maxLength={7}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardAppearance={scheme}
              placeholderTextColor={colors.muted}
              style={styles.input}
            />
            {error ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            ) : null}
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                if (
                  (background.trim() && !normalizeHex(background)) ||
                  (foreground.trim() && !normalizeHex(foreground))
                ) {
                  setError("请输入六位颜色，如 #102136。");
                  return;
                }
                setError(null);
                onChange(preview);
              }}
              style={[styles.button, styles.apply]}
            >
              <Text style={styles.applyText}>应用自定义配色</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              onPress={reset}
              style={styles.button}
            >
              <Text style={styles.buttonText}>恢复默认配色</Text>
            </Pressable>
            <Text style={styles.hint}>
              文字会自动保持可读。已有终端高亮会保留，普通文字使用所选文字色。配色只保存在这台手机。
            </Text>
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </SwipeModal>
  );
}
const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: "#00000099",
      justifyContent: "flex-end",
    },
    sheet: {
      height: "90%",
      backgroundColor: colors.panel,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      overflow: "hidden",
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingTop: 12,
    },
    heading: { color: colors.ink, fontSize: 22, fontWeight: "600" },
    content: { padding: 20, gap: 12 },
    subtitle: { color: colors.secondary, fontSize: 14 },
    preview: { height: 144, borderRadius: 12, overflow: "hidden" },
    presets: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    preset: {
      flexBasis: "30%",
      flexGrow: 1,
      minHeight: 56,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 8,
      borderWidth: 2,
    },
    label: { color: colors.secondary, fontSize: 14 },
    input: {
      color: colors.ink,
      backgroundColor: colors.input,
      fontSize: 16,
      fontFamily: "Menlo",
      minHeight: 48,
      padding: 12,
      borderRadius: 8,
    },
    button: {
      minHeight: 44,
      padding: 12,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 8,
    },
    buttonText: { color: colors.accent, fontSize: 14 },
    apply: { backgroundColor: colors.accent },
    applyText: { color: colors.screen, fontSize: 14, fontWeight: "600" },
    error: { color: colors.blocked, fontSize: 14 },
    hint: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  }),
);
