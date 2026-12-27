import { Platform, StyleSheet, Text, View } from "react-native";
import type { HerdrDialog } from "../herdr/contracts.ts";
import { themedStyles } from "./AppTheme.tsx";
import { InteractionOption, InteractionPanel } from "./InteractionPanel.tsx";

export function AnswerDock({
  dialog,
  disabled,
  busy,
  sent,
  onChoose,
  showKeyboard,
  onKeyboard,
}: {
  dialog: HerdrDialog;
  disabled: boolean;
  busy: boolean;
  sent: string | null;
  onChoose(option: HerdrDialog["options"][number]): void;
  showKeyboard: boolean;
  onKeyboard(): void;
}) {
  const { styles } = useStyles();
  if (dialog.family === "permission") return null;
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
