import { useRef } from "react";
import {
  Alert,
  type GestureResponderEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { HerdrDialog } from "../herdr/contracts.ts";
import type { TerminalChoices } from "./approval.ts";
import { BoardIcon } from "./BoardIcon.tsx";
import { themedStyles } from "./AppTheme.tsx";
import { InteractionOption, InteractionPanel } from "./InteractionPanel.tsx";

export function AnswerDock({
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
  dialog: HerdrDialog;
  approval: TerminalChoices | null;
  disabled: boolean;
  busy: boolean;
  sent: string | null;
  onChoose(optionID: string): void;
  onConfirmRule(optionID: string, label: string): void;
  showKeyboard: boolean;
  onKeyboard(): void;
}) {
  const { styles, colors } = useStyles();
  const touched = useRef<HerdrDialog | null>(null);

  // The terminal already displays the question, command, numbered choices
  // and warnings. Keep only shortcuts here, including in unwrapped mode.
  if (dialog.family === "permission") {
    const locked = disabled || busy || sent !== null;
    const rules = approval?.rules ?? [];
    const rule = rules.length === 1 ? rules[0] : undefined;
    const middle =
      rules.length > 1 ? rules[0]!.id + "–" + rules.at(-1)!.id : rule?.id;
    // Keep native responders mounted between consecutive requests. A touch
    // that began on the previous one must never answer its replacement.
    // VoiceOver activates a button directly, without a touch sequence.
    function canSubmit({ nativeEvent }: GestureResponderEvent) {
      return !locked && (!nativeEvent.touches || touched.current === dialog);
    }
    function otherChoices(event: GestureResponderEvent) {
      if (!canSubmit(event)) return;
      if (!rule?.supported) {
        onKeyboard();
        return;
      }
      Alert.alert(
        "允许并记住这条规则？",
        rule.scope + "\n\n" + dialog.subject,
        [
          { text: "取消", style: "cancel" },
          {
            text: "确认并允许",
            onPress: () => onConfirmRule(rule.id, rule.label),
          },
        ],
        { cancelable: true },
      );
    }
    return (
      <View
        style={styles.shortcuts}
        onTouchStart={({ nativeEvent }) => {
          touched.current =
            !locked && nativeEvent.touches.length === 1 ? dialog : null;
        }}
        onTouchCancel={() => {
          touched.current = null;
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={showKeyboard ? "收起终端按键" : "终端按键"}
          accessibilityState={{ expanded: showKeyboard }}
          onPress={onKeyboard}
          style={({ pressed }) => [styles.key, pressed && styles.pressed]}
        >
          <BoardIcon
            name="keyboard"
            size={22}
            color={showKeyboard ? colors.sessionAccent : colors.sessionMeta}
          />
          {(!approval || showKeyboard) && (
            <Text style={styles.keyText}>
              {showKeyboard ? "收起" : "终端按键"}
            </Text>
          )}
        </Pressable>
        {approval && !showKeyboard && (
          <>
            {!!middle && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  rule?.supported
                    ? rule.id + "，" + rule.label
                    : "在终端选择 " + middle
                }
                accessibilityHint={
                  rule?.supported ? "确认授权范围后才会提交" : "只打开数字键"
                }
                accessibilityState={{ disabled: locked }}
                disabled={locked}
                onPress={otherChoices}
                style={({ pressed }) => [
                  styles.key,
                  locked && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.keyText}>{middle}…</Text>
              </Pressable>
            )}
            <View style={styles.space} />
            {[approval.deny, approval.allow].map((option) => {
              const yes = option === approval.allow;
              return (
                <Pressable
                  key={yes ? "yes" : "no"}
                  accessibilityRole="button"
                  accessibilityLabel={option.label}
                  accessibilityHint={yes ? "同意当前请求" : "拒绝当前请求"}
                  accessibilityState={{ disabled: locked }}
                  disabled={locked}
                  onPress={(event) => {
                    if (canSubmit(event)) onChoose(option.id);
                  }}
                  style={({ pressed }) => [
                    styles.choice,
                    locked && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={[styles.label, yes && styles.yes]}>
                    {option.label.split(",", 1)[0]}
                  </Text>
                </Pressable>
              );
            })}
          </>
        )}
      </View>
    );
  }
  const title = { select: "回答问题", plan: "计划确认", trust: "目录信任" }[
    dialog.family
  ];
  return (
    <InteractionPanel
      title={title}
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
    shortcuts: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingVertical: 3,
    },
    key: {
      minWidth: 44,
      minHeight: 44,
      flexDirection: "row",
      gap: 8,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 8,
    },
    keyText: { color: colors.sessionMeta, fontSize: 15 },
    space: { flex: 1 },
    choice: {
      minHeight: 44,
      minWidth: 68,
      justifyContent: "center",
      alignItems: "center",
      paddingHorizontal: 12,
    },
    label: { fontSize: 17, color: colors.sessionText },
    yes: { fontWeight: "600", color: colors.sessionAccent },
    disabled: { opacity: 0.42 },
    pressed: { opacity: 0.48 },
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
