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
import { ApprovalSummary } from "./ApprovalReview.tsx";
import { InteractionOption, InteractionPanel } from "./InteractionPanel.tsx";

export function AnswerDock({
  reviewing,
  details,
  onDetails,
  dialog,
  approval,
  disabled,
  busy,
  sent,
  onChoose,
  onConfirmRule,
  showKeyboard,
  onKeyboard,
  onReview,
}: {
  reviewing: boolean;
  details: boolean;
  onDetails(expand: boolean): void;
  dialog: HerdrDialog;
  approval: QuickApproval | null;
  disabled: boolean;
  busy: boolean;
  sent: string | null;
  onChoose(optionID: string): void;
  onConfirmRule(optionID: string, label: string): void;
  showKeyboard: boolean;
  onKeyboard(): void;
  onReview(): void;
}) {
  const { styles } = useStyles();
  const { width, fontScale } = useWindowDimensions();
  const [deferred, setDeferred] = useState(false);
  if (approval?.review && !reviewing)
    return (
      <View style={styles.line}>
        {showKeyboard ? (
          <Text style={[styles.caption, styles.equal]}>
            数字键会直接发送到终端
          </Text>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={onKeyboard}
            disabled={disabled || busy || !!sent}
            style={styles.link}
          >
            <Text style={styles.laterText}>终端按键</Text>
          </Pressable>
        )}
        {!showKeyboard && <View style={styles.equal} />}
        <Pressable
          accessibilityRole="button"
          onPress={onReview}
          style={styles.link}
        >
          <Text style={styles.linkText}>返回授权</Text>
        </Pressable>
      </View>
    );
  if (approval && !showKeyboard) {
    const { allow, deny, rules } = approval;
    const requestRule = (rule: QuickApproval["rules"][number]) => {
      if (!rule.supported) {
        onKeyboard();
        return;
      }
      Alert.alert(
        "允许并记住这条规则？",
        approval.review?.title === "修改文件"
          ? rule.scope + "\n\n" + approval.review.code
          : rule.scope,
        [
          { text: "取消", style: "cancel" },
          {
            text: "确认并允许",
            onPress: () => onConfirmRule(rule.id, rule.label),
          },
        ],
        { cancelable: true },
      );
    };
    const stacked = !reviewing && width / fontScale < 355;
    const choice = (
      number: string,
      label: string,
      press: () => void,
      kind: "once" | "rule" | "deny",
    ) => (
      <Pressable
        key={number || kind}
        accessibilityRole="button"
        accessibilityLabel={number ? number + "，" + label : label}
        accessibilityHint={
          kind === "rule" ? "打开终端按键，手动选择" : undefined
        }
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={press}
        style={({ pressed }) => [
          styles.choice,
          !stacked && styles.equal,
          reviewing && styles.reviewChoice,
          kind === "once" && styles.allow,
          kind === "once" && reviewing && styles.allowReview,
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
          {number && number + " "}
          {label}
        </Text>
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
        {reviewing && approval.review && !details && (
          <ApprovalSummary
            review={approval.review}
            onExpand={() => onDetails(true)}
          />
        )}
        {!reviewing && (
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
          <View style={disabled && styles.inactive}>
            {reviewing && details && (
              <View style={styles.line}>
                <View style={styles.equal}>
                  {approval.provider === "Claude Code" && rules.length > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityHint="打开原终端按键，不会自动发送选项"
                      style={styles.ruleLink}
                      onPress={onKeyboard}
                      disabled={disabled}
                    >
                      <Text style={styles.linkText}>
                        在终端选择{" "}
                        {rules.length > 1 ? "2–" + (rules.length + 1) : "2"}
                      </Text>
                    </Pressable>
                  ) : (
                    rules.map((rule) => (
                      <Pressable
                        key={rule.id}
                        accessibilityRole="button"
                        accessibilityHint={
                          rule.supported ? rule.scope : "打开终端按键，手动选择"
                        }
                        style={styles.ruleLink}
                        onPress={() => requestRule(rule)}
                        disabled={disabled}
                      >
                        <Text style={styles.linkText}>
                          {rules.length > 1 && rule.id + " "}
                          {rule.supported
                            ? "允许并记住…"
                            : "在终端选择其他选项"}
                        </Text>
                        {rules.length > 1 && (
                          <Text style={[styles.caption, styles.equal]}>
                            {rule.scope}
                          </Text>
                        )}
                      </Pressable>
                    ))
                  )}
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="稍后处理，收起授权"
                  style={styles.later}
                  onPress={() => {
                    onDetails(false);
                    setDeferred(true);
                  }}
                >
                  <Text style={styles.laterText}>稍后</Text>
                </Pressable>
              </View>
            )}
            <View style={stacked ? styles.stack : styles.line}>
              {choice(
                reviewing ? "" : "1",
                reviewing ? "继续一次" : "允许一次",
                () => onChoose(allow.id),
                "once",
              )}
              {!reviewing &&
                !!rules.length &&
                choice(
                  rules.length === 1 ? "2" : "2–" + (rules.length + 1),
                  "手动选",
                  onKeyboard,
                  "rule",
                )}
              {choice(
                reviewing ? "" : String(rules.length + 2),
                "拒绝",
                () => onChoose(deny.id),
                "deny",
              )}
              {reviewing && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: details }}
                  style={styles.later}
                  onPress={() => onDetails(!details)}
                >
                  <Text style={styles.linkText}>
                    {details ? "收起" : "详情"}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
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
    ruleLink: {
      minHeight: 44,
      flexDirection: "row",
      gap: 4,
      alignItems: "center",
      alignSelf: "flex-start",
      marginBottom: 4,
    },
    later: {
      minHeight: 48,
      minWidth: 48,
      alignItems: "center",
      justifyContent: "center",
    },
    laterText: { color: colors.sessionMeta, fontSize: 15 },
    reviewChoice: { minHeight: 48, backgroundColor: colors.sessionLine + "85" },
    allow: { backgroundColor: colors.accent },
    allowReview: { backgroundColor: colors.sessionAccent },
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
