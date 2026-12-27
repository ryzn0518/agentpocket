import { useRef } from "react";
import {
  type GestureResponderEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { HerdrDialog } from "../herdr/contracts.ts";
import type {
  TerminalChoices,
  TerminalChoice,
} from "../herdr/terminalChoices.ts";
import { BoardIcon } from "./BoardIcon.tsx";
import { themedStyles } from "./AppTheme.tsx";
import { InteractionOption, InteractionPanel } from "./InteractionPanel.tsx";

export function AnswerDock({
  dialog,
  choices,
  disabled,
  busy,
  sent,
  onChoose,
  showKeyboard,
  onKeyboard,
}: {
  dialog: HerdrDialog;
  choices: TerminalChoices | null;
  disabled: boolean;
  busy: boolean;
  sent: string | null;
  onChoose(option: TerminalChoice): void;
  showKeyboard: boolean;
  onKeyboard(): void;
}) {
  const { styles, colors } = useStyles();
  const touched = useRef<HerdrDialog | null>(null);

  // The terminal already displays the question, command, numbered choices
  // and warnings. Keep only shortcuts here, including in unwrapped mode.
  if (dialog.family === "permission") {
    const locked = disabled || busy || sent !== null;
    // Keep native responders mounted between consecutive requests. A touch
    // that began on the previous one must never answer its replacement.
    // VoiceOver activates a button directly, without a touch sequence.
    function canSubmit({ nativeEvent }: GestureResponderEvent) {
      return !locked && (!nativeEvent.touches || touched.current === dialog);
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
          {(!choices || showKeyboard) && (
            <Text style={styles.keyText}>
              {showKeyboard ? "收起" : "终端按键"}
            </Text>
          )}
        </Pressable>
        {choices && !showKeyboard && (
          <>
            <View style={styles.numbers}>
              {choices.numbers.map((option) => (
                <Pressable
                  key={option.digit}
                  accessibilityRole="button"
                  accessibilityLabel={option.digit + "，" + option.label}
                  accessibilityState={{ disabled: locked }}
                  disabled={locked}
                  onPress={(event) => {
                    if (canSubmit(event)) onChoose(option);
                  }}
                  style={({ pressed }) => [
                    styles.key,
                    locked && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.digit}>{option.digit}</Text>
                </Pressable>
              ))}
            </View>
            {[choices.deny, choices.allow].map((option) => {
              const yes = option === choices.allow;
              return (
                <Pressable
                  key={yes ? "yes" : "no"}
                  accessibilityRole="button"
                  accessibilityLabel={option.label}
                  accessibilityHint={yes ? "同意当前请求" : "拒绝当前请求"}
                  accessibilityState={{ disabled: locked }}
                  disabled={locked}
                  onPress={(event) => {
                    if (canSubmit(event)) onChoose(option);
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
          onPress={() => onChoose(item)}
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
    numbers: { flex: 1, flexDirection: "row", flexWrap: "wrap" },
    digit: {
      color: colors.sessionText,
      fontSize: 17,
      fontVariant: ["tabular-nums"],
    },
    choice: {
      minHeight: 44,
      minWidth: 64,
      justifyContent: "center",
      alignItems: "center",
      paddingHorizontal: 10,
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
