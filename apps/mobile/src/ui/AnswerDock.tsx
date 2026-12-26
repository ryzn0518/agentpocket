import { useState } from "react";
import type { QuickApproval } from "./approval.ts";
import {
  Alert,
  Pressable,
  Platform,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import type { HerdrDialog } from "../herdr/contracts.ts";
import { themedStyles } from "./AppTheme.tsx";
import { InteractionOption, InteractionPanel } from "./InteractionPanel.tsx";

export function AnswerDock({
  compact = false,
  dialog,
  approval,
  disabled,
  busy,
  sent,
  onChoose,
  onConfirmRule,
  showKeyboard,
  onKeyboard,
}: {
  compact?: boolean;
  dialog: HerdrDialog;
  approval: QuickApproval | null;
  disabled: boolean;
  busy: boolean;
  sent: string | null;
  onChoose(optionID: string): void;
  onConfirmRule(optionID: string, label: string): void;
  showKeyboard: boolean;
  onKeyboard(): void;
}) {
  const { styles } = useStyles();
  const { width, fontScale } = useWindowDimensions();
  const [deferred, setDeferred] = useState(false);
  if (approval && !showKeyboard) {
    const { allow, deny, rules } = approval;
    const manualOnly =
      rules.length > 0 && rules.every((rule) => !rule.supported);
    const stacked =
      (!manualOnly && rules.length > 1) || width / fontScale < 355;
    const choice = (
      number: string,
      label: string,
      press: () => void,
      kind: "once" | "rule" | "deny",
      detail?: string,
    ) => (
      <Pressable
        key={number}
        accessibilityRole="button"
        accessibilityLabel={`${number}，${label}`}
        accessibilityHint={
          kind === "rule" && manualOnly ? "打开终端按键，手动选择" : undefined
        }
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={press}
        style={({ pressed }) => [
          styles.choice,
          !stacked && styles.equal,
          kind === "once" && styles.allow,
          kind === "rule" && styles.remember,
          pressed && styles.inactive,
        ]}
      >
        <Text
          style={[
            styles.question,
            styles.choiceLabel,
            kind === "once" && styles.allowText,
            kind === "rule" && styles.ruleText,
          ]}
        >
          {number} {label}
        </Text>
        {!!detail && <Text style={styles.caption}>{detail}</Text>}
      </Pressable>
    );
    if (deferred && !sent && !busy)
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="展开待授权操作"
          onPress={() => setDeferred(false)}
          style={[styles.line, styles.resume]}
        >
          <Text numberOfLines={1} style={styles.title}>
            待授权 · {approval.title}
          </Text>
          <Text style={styles.linkText}>展开</Text>
        </Pressable>
      );
    return (
      <View style={styles.quick}>
        {!compact && (
          <View style={styles.line}>
            <Text accessibilityRole="header" style={styles.title}>
              {approval.provider} · {approval.title}
            </Text>
            {!busy && !sent && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="稍后处理，收起授权"
                style={styles.link}
                onPress={() => {
                  setDeferred(true);
                }}
              >
                <Text style={styles.linkText}>稍后</Text>
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              style={styles.link}
              onPress={onKeyboard}
            >
              <Text style={styles.linkText}>终端操作</Text>
            </Pressable>
          </View>
        )}
        {busy || sent ? (
          <Text accessibilityLiveRegion="polite" style={styles.result}>
            {busy
              ? "正在提交…"
              : sent === allow.label
                ? "已发送允许一次"
                : sent === deny.label
                  ? "已发送拒绝"
                  : "已发送允许并记住规则"}
          </Text>
        ) : (
          <View
            style={[
              stacked ? styles.stack : styles.line,
              disabled && styles.inactive,
            ]}
          >
            {choice("1", "允许一次", () => onChoose(allow.id), "once")}
            {manualOnly
              ? choice(
                  rules.length === 1 ? "2" : `2–${rules.length + 1}`,
                  "手动选",
                  onKeyboard,
                  "rule",
                )
              : rules.map((rule) =>
                  choice(
                    rule.id,
                    rule.supported ? "允许并记住" : "终端选择",
                    () => {
                      if (!rule.supported) {
                        onKeyboard();
                        return;
                      }
                      Alert.alert(
                        "允许并记住这条规则？",
                        `${rule.scope}\n\n本次操作\n${dialog.subject}`,
                        [
                          { text: "取消", style: "cancel" },
                          {
                            text: "确认并允许",
                            onPress: () => onConfirmRule(rule.id, rule.label),
                          },
                        ],
                        { cancelable: true },
                      );
                    },
                    "rule",
                    stacked ? rule.scope : undefined,
                  ),
                )}
            {choice(
              String(rules.length + 2),
              "拒绝",
              () => onChoose(deny.id),
              "deny",
            )}
          </View>
        )}
        {!sent && !busy && !manualOnly && rules.some((r) => !r.supported) && (
          <Text style={styles.caption}>
            未提供快捷操作的选项，请在终端中手动选择。
          </Text>
        )}
      </View>
    );
  }
  const title = {
    select: "回答问题",
    plan: "计划确认",
    trust: "目录信任",
    permission: "操作授权",
  }[dialog.family];
  return (
    <InteractionPanel
      title={approval && showKeyboard ? "数字键直接发到终端" : title}
      manual={showKeyboard}
      onManual={onKeyboard}
      hint={
        busy ? "正在提交…" : sent ? `已发送：${sent}` : "点选答案后立即提交"
      }
    >
      <Text selectable style={styles.question}>
        {dialog.question}
      </Text>
      {!!dialog.subject && (
        <View style={styles.subject}>
          <Text style={styles.caption}>操作内容与上下文</Text>
          <Text selectable style={styles.code}>
            {dialog.subject}
          </Text>
        </View>
      )}
      {dialog.options.map((item) => (
        <InteractionOption
          key={item.id}
          label={item.label}
          description={item.description}
          immediate
          selected={sent === item.label}
          disabled={disabled}
          onPress={() => onChoose(item.id)}
        />
      ))}
    </InteractionPanel>
  );
}
const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    resume: { paddingHorizontal: 10, minHeight: 44 },
    quick: { paddingHorizontal: 4, paddingBottom: 4, gap: 8 },
    line: { flexDirection: "row", alignItems: "center", gap: 8 },
    title: {
      flex: 1,
      fontSize: 15,
      fontWeight: "600",
      color: colors.sessionText,
    },
    link: {
      minHeight: 40,
      minWidth: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    linkText: { color: colors.sessionAccent, fontSize: 14, fontWeight: "500" },
    stack: { gap: 6 },
    equal: { flex: 1 },
    remember: { backgroundColor: colors.attention },
    ruleText: { color: colors.blocked },
    choiceLabel: { fontSize: 14, textAlign: "center" },
    choice: {
      paddingVertical: 6,
      paddingHorizontal: 3,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      minHeight: 46,
      backgroundColor: colors.input,
    },
    allow: { backgroundColor: colors.accent },
    allowText: { color: colors.screen },
    result: {
      textAlign: "center",
      paddingVertical: 14,
      color: colors.sessionMeta,
    },
    inactive: { opacity: 0.5 },
    question: {
      color: colors.sessionText,
      fontSize: 15,
      fontWeight: "600",
      lineHeight: 22,
    },
    subject: {
      padding: 10,
      gap: 6,
      borderRadius: 8,
      backgroundColor: colors.sessionField,
    },
    caption: { color: colors.sessionMeta, fontSize: 11 },
    code: {
      color: colors.sessionText,
      fontSize: 12,
      lineHeight: 18,
      fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
    },
  }),
);
