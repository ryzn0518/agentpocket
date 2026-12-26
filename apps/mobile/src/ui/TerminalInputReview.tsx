import { useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { plainScreen } from "../herdr/screen.ts";
import type { TerminalInput } from "../herdr/terminalInput.ts";
import { themedStyles } from "./AppTheme.tsx";
import { BoardIcon } from "./BoardIcon.tsx";

export function TerminalInputReview({
  input,
  original,
  fontSize,
  onManual,
}: {
  input: TerminalInput;
  original: string;
  fontSize: number;
  onManual?: () => void;
}) {
  const { styles, colors } = useStyles();
  const [raw, setRaw] = useState(false);
  const code = [
    styles.code,
    { fontSize, lineHeight: Math.ceil(fontSize * 1.55) },
  ];
  const local = /^Environment:\s*local$/.test(input.info);
  return (
    <View style={styles.page}>
      <ScrollView
        key={raw ? "raw" : "review"}
        contentContainerStyle={styles.content}
        alwaysBounceVertical={false}
      >
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={styles.title}>
            允许发送到终端吗？
          </Text>
          <Pressable
            accessibilityRole="button"
            style={styles.link}
            onPress={() => setRaw(!raw)}
          >
            <Text style={styles.linkText}>{raw ? "返回预览" : "查看原文"}</Text>
          </Pressable>
        </View>
        {raw ? (
          <Text selectable style={code}>
            {plainScreen(original)}
          </Text>
        ) : (
          <>
            {input.info && !local ? (
              <Text selectable style={styles.info}>
                {input.info}
              </Text>
            ) : null}
            <View style={styles.warning}>
              <Text style={styles.mark}>!</Text>
              <Text selectable style={styles.warningText}>
                {input.standardWarning
                  ? "终端在沙箱外运行，会绕过受管网络代理。启动后，工作目录和终端状态可能已改变。"
                  : input.warning}
              </Text>
            </View>
            <View style={styles.panel}>
              <View style={styles.bar}>
                <BoardIcon
                  name="terminal"
                  size={18}
                  color={colors.sessionMeta}
                />
                <Text style={styles.label}>
                  {local ? "本机终端" : "终端输入"}
                </Text>
                <Text style={styles.meta}>{input.lines.length} 行</Text>
              </View>
              <View style={styles.script}>
                {input.lines.map((line, i) => (
                  <View style={styles.row} key={i}>
                    <Text accessible={false} style={[code, styles.number]}>
                      {i + 1}
                    </Text>
                    <Text selectable style={[code, styles.line]}>
                      {line}
                    </Text>
                  </View>
                ))}
              </View>
              {input.enter && (
                <View style={styles.end}>
                  <Text style={styles.endText}>
                    ↵　末尾含换行，发送后可能直接执行
                  </Text>
                </View>
              )}
            </View>
            {input.wrapped && (
              <Text style={styles.meta}>
                已保留终端折行。可查看原文核对输入。
              </Text>
            )}
          </>
        )}
      </ScrollView>
      {onManual && (
        <View style={styles.legacy}>
          <Text style={styles.meta}>当前 Hub 未提供快捷授权</Text>
          <Pressable
            accessibilityRole="button"
            style={styles.link}
            onPress={onManual}
          >
            <Text style={styles.linkText}>打开终端操作</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.sessionBar },
    content: {
      paddingHorizontal: 16,
      paddingTop: 10,
      paddingBottom: 22,
      gap: 14,
    },
    heading: { flexDirection: "row", alignItems: "center", gap: 10 },
    title: {
      flex: 1,
      color: colors.sessionText,
      fontSize: 20,
      fontWeight: "600",
      letterSpacing: -0.4,
    },
    link: { minHeight: 44, justifyContent: "center", paddingHorizontal: 3 },
    linkText: { color: colors.sessionAccent, fontSize: 14, fontWeight: "500" },
    info: { fontSize: 13, color: colors.sessionMeta, lineHeight: 20 },
    warning: {
      flexDirection: "row",
      borderRadius: 12,
      backgroundColor: colors.attention,
      padding: 12,
      gap: 10,
    },
    mark: {
      color: colors.blocked,
      borderWidth: 1.4,
      borderColor: colors.blocked,
      width: 17,
      height: 17,
      borderRadius: 9,
      lineHeight: 15,
      textAlign: "center",
      fontWeight: "700",
      fontSize: 12,
      marginTop: 2,
    },
    warningText: {
      flex: 1,
      color: colors.blocked,
      fontSize: 13,
      lineHeight: 20,
    },
    panel: {
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.sessionLine,
      overflow: "hidden",
      backgroundColor: colors.sessionLine + "26",
    },
    bar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.sessionLine,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    label: {
      fontWeight: "600",
      fontSize: 13,
      color: colors.sessionText,
      flex: 1,
    },
    meta: { fontSize: 12, color: colors.sessionMeta, lineHeight: 18 },
    script: { paddingVertical: 12, paddingRight: 12, gap: 7 },
    row: { flexDirection: "row", gap: 12 },
    code: {
      fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
      color: colors.sessionText,
    },
    number: {
      minWidth: 29,
      textAlign: "right",
      color: colors.sessionMeta,
      opacity: 0.78,
    },
    line: { flex: 1 },
    end: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.sessionLine,
      padding: 12,
    },
    endText: { color: colors.sessionMeta, fontSize: 12, lineHeight: 18 },
    legacy: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
    },
  }),
);
