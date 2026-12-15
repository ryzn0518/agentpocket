import {
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from "react";
import {
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { HerdrAgent, HerdrKey } from "../herdr/contracts.ts";
import { themedStyles } from "./AppTheme.tsx";
import {
  composerAction,
  insertLineBreak,
  suggestedCommands,
  supportsSlashCommands,
} from "./composer.ts";
import type { SessionStatus } from "./sessionStatus.ts";
import { CommandSheet } from "./CommandSheet.tsx";

const extraKeys: [HerdrKey, string][] = [
  ["esc", "Esc"],
  ["up", "↑"],
  ["down", "↓"],
  ["left", "←"],
  ["right", "→"],
  ["tab", "Tab"],
  ["space", "空格"],
  ["backspace", "退格"],
  ["1", "1"],
  ["2", "2"],
  ["3", "3"],
  ["y", "y"],
  ["n", "n"],
  ["ctrl+c", "Ctrl+C"],
];

export function TerminalControls({
  agent,
  draft,
  supportsInput,
  ready,
  editing,
  manualDialog,
  menuOpen = false,
  status = {},
  attachments,
  onDraft,
  onKey,
  onSend,
}: {
  agent: HerdrAgent;
  draft: string;
  supportsInput: boolean;
  ready: boolean;
  editing: boolean;
  manualDialog: boolean;
  menuOpen?: boolean;
  status?: SessionStatus;
  attachments?: {
    count: number;
    ready: boolean;
    enabled: boolean;
    content: ReactNode;
    onAdd(): void;
  };
  onDraft(value: string): void;
  onKey(key: HerdrKey): Promise<boolean>;
  onSend(
    value: string,
    terminal: boolean,
    preserveDraft?: boolean,
  ): Promise<boolean>;
}) {
  const { styles, colors, scheme } = useStyles();
  const [expanded, setExpanded] = useState(manualDialog);
  const [manual, setManual] = useState(false);
  const [commandsOpen, setCommandsOpen] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<"message" | { key: string } | null>(
    null,
  );
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const selection = useRef({ start: draft.length, end: draft.length });
  const action = composerAction(
    agent,
    manual || manualDialog,
    draft,
    supportsInput,
    ready,
    attachments?.count ?? 0,
  );
  const keyReady = ready && supportsInput && !sending;
  const suggestions =
    menuOpen || manualDialog ? [] : suggestedCommands(agent, draft);
  const canOpenCommand =
    ready &&
    supportsInput &&
    !sending &&
    !menuOpen &&
    !manualDialog &&
    !attachments?.count &&
    ["idle", "done"].includes(agent.agent_status);
  useEffect(() => {
    if (menuOpen) setExpanded(true);
  }, [menuOpen]);
  useEffect(() => {
    if (!receipt) return;
    const timer = setTimeout(
      () => setReceipt(null),
      receipt === "message" ? 850 : 1200,
    );
    return () => clearTimeout(timer);
  }, [receipt]);

  const pressKey = async (key: HerdrKey, label: string) => {
    if (!keyReady) return;
    setReceipt(null);
    setSending(label);
    try {
      if (await onKey(key)) setReceipt({ key: label });
    } finally {
      setSending(null);
    }
  };
  const submit = async (text: string) => {
    if (
      sending ||
      (!text.trim() && !attachments?.count) ||
      (Boolean(attachments?.count) && !attachments?.ready) ||
      !composerAction(
        agent,
        manual || manualDialog,
        text,
        supportsInput,
        ready,
        attachments?.count ?? 0,
      ).enabled
    )
      return;
    setReceipt(null);
    setSending("文字");
    try {
      if (
        await onSend(text, action.terminal || (action.command && supportsInput))
      ) {
        setReceipt("message");
      }
    } finally {
      setSending(null);
    }
  };
  const openCommand = async (command: string) => {
    if (!canOpenCommand) return;
    setCommandsOpen(false);
    setReceipt(null);
    setSending(command);
    Keyboard.dismiss();
    try {
      if (await onSend(command, true, true)) setReceipt("message");
    } finally {
      setSending(null);
    }
  };
  const newline = () => {
    const next = insertLineBreak(draft, selection.current);
    if (next.text.length > 8000) return;
    setReceipt(null);
    onDraft(next.text);
    input.current?.focus();
    requestAnimationFrame(() =>
      input.current?.setSelection(next.cursor, next.cursor),
    );
  };
  const button = (
    label: string,
    spoken: string,
    disabled: boolean,
    press: () => void,
    primary = false,
  ) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={press}
      style={({ pressed }) => [
        styles.key,
        primary && styles.primary,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.keyText, primary && styles.primaryText]}>
        {label}
      </Text>
    </Pressable>
  );
  // A fast second tap on Send must not hit a newly exposed Enter key.
  const justSent = receipt === "message" && action.enter;
  const feedback = sending
    ? `正在发送 ${sending}…`
    : receipt === "message"
      ? "已发送"
      : receipt
        ? `已发送 ${receipt.key}`
        : null;
  const hint = action.terminal
    ? "终端输入…"
    : action.working
      ? "工作中，先写草稿…"
      : "发送消息…";
  return (
    <>
      {commandsOpen && !manualDialog && !menuOpen && (
        <CommandSheet
          enabled={canOpenCommand}
          onClose={() => setCommandsOpen(false)}
          onCommand={(command) => void openCommand(command)}
          onKeys={() => {
            setCommandsOpen(false);
            setExpanded(true);
          }}
        />
      )}
      {attachments?.content}
      {!!attachments?.count && (action.terminal || action.command) && (
        <Text style={styles.statusText}>
          附件需要在普通消息模式发送，请先切回消息输入。
        </Text>
      )}
      {suggestions.length > 0 && (
        <ScrollView
          style={styles.suggestions}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.suggestionList}
        >
          {suggestions.map((item) => (
            <Pressable
              key={item.command}
              accessibilityRole="button"
              accessibilityLabel={`填入 ${item.command}，${item.label}`}
              disabled={!editing || !!sending}
              onPress={() => {
                onDraft(item.command);
                input.current?.focus();
              }}
              style={styles.suggestion}
            >
              <Text style={styles.command}>{item.command}</Text>
              <View style={styles.suggestionBody}>
                <Text style={styles.suggestionLabel}>{item.label}</Text>
                <Text style={styles.statusText}>{item.detail}</Text>
              </View>
            </Pressable>
          ))}
        </ScrollView>
      )}
      {feedback ? (
        <Text accessibilityLiveRegion="polite" style={styles.feedback}>
          {feedback}
        </Text>
      ) : null}
      {expanded ? (
        <ScrollView
          horizontal
          style={styles.drawer}
          keyboardShouldPersistTaps="always"
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.row}
        >
          {button("换行", "在草稿中换行", !editing || !!sending, newline)}
          {supportsInput &&
            button(
              "回车",
              "只发送回车，保留草稿",
              !keyReady,
              () => void pressKey("enter", "回车"),
            )}
          {action.canSwitch &&
            !manualDialog &&
            button(
              action.terminal ? "切回消息" : "终端输入",
              action.terminal ? "切回消息" : "切换终端输入",
              !!sending,
              () => setManual(!manual),
            )}
          {supportsInput &&
            extraKeys.map(([key, label]) =>
              button(
                label,
                `发送 ${label} 按键`,
                !keyReady,
                () => void pressKey(key, label),
              ),
            )}
        </ScrollView>
      ) : null}
      <View style={styles.row}>
        {attachments && !manualDialog
          ? button(
              "＋",
              "添加图片",
              !attachments.enabled || !!sending,
              attachments.onAdd,
            )
          : supportsInput &&
            button(
              "Esc",
              "发送 Esc",
              !keyReady,
              () => void pressKey("esc", "Esc"),
            )}
        <View style={styles.field}>
          {action.terminal && <Text style={styles.terminal}>&gt;_</Text>}
          <TextInput
            ref={input}
            keyboardAppearance={scheme}
            selectionColor={colors.sessionAccent}
            accessibilityLabel={
              action.terminal ? "终端输入并回车" : "给 Agent 的消息"
            }
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            editable={editing && sending !== "文字"}
            value={draft}
            maxLength={8000}
            onSelectionChange={(e) => {
              selection.current = e.nativeEvent.selection;
            }}
            onChangeText={(value) => {
              setReceipt(null);
              onDraft(value);
            }}
            returnKeyType={action.working || !ready ? "default" : "send"}
            submitBehavior={action.working || !ready ? "newline" : "submit"}
            onSubmitEditing={(e) => void submit(e.nativeEvent.text)}
            placeholder={menuOpen ? "当前有提示等待处理" : hint}
            placeholderTextColor={
              feedback ? colors.sessionReady : colors.sessionHint
            }
            style={styles.draft}
          />
          {!supportsSlashCommands(agent) && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={expanded ? "收起按键" : "展开按键与换行"}
              accessibilityState={{ expanded }}
              onPress={() => setExpanded(!expanded)}
              style={styles.toggle}
            >
              <Text style={styles.toggleText}>
                {expanded ? "收起" : "按键"}
              </Text>
            </Pressable>
          )}
        </View>
        {button(
          justSent
            ? "✓"
            : attachments?.count && !attachments.ready
              ? "准备中"
              : action.label,
          action.working && !action.enter
            ? "工作中，草稿保留至手动发送"
            : justSent
              ? "已发送"
              : action.enter
                ? "发送回车键"
                : action.command
                  ? "执行斜杠命令并回车"
                  : action.terminal
                    ? "提交到终端并回车"
                    : "发送消息并回车",
          !action.enabled ||
            !!sending ||
            justSent ||
            (Boolean(attachments?.count) && !attachments?.ready),
          () =>
            action.enter ? void pressKey("enter", "回车") : void submit(draft),
          !action.enter,
        )}
      </View>
      {supportsSlashCommands(agent) && !manualDialog && !menuOpen && (
        <View style={styles.sessionStatus}>
          {status.model && (
            <Text numberOfLines={1} style={styles.statusText}>
              模型 {status.model}
            </Text>
          )}
          {status.effort && (
            <Text style={styles.statusText}>推理 {status.effort}</Text>
          )}
          {status.context && (
            <Text numberOfLines={1} style={[styles.statusText, styles.context]}>
              {status.context}
            </Text>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={expanded ? "收起终端按键" : "展开终端按键"}
            accessibilityState={{ expanded }}
            onPress={() => setExpanded(!expanded)}
            style={styles.commandButton}
          >
            <Text style={styles.controlLabel}>
              {expanded ? "收起按键" : "按键"}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="打开会话操作面板"
            onPress={() => {
              Keyboard.dismiss();
              setCommandsOpen(true);
            }}
            style={styles.commandButton}
          >
            <Text style={styles.controlLabel}>更多 ⋯</Text>
          </Pressable>
        </View>
      )}
    </>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    sessionStatus: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 4,
    },
    commandButton: {
      minHeight: 44,
      minWidth: 48,
      justifyContent: "center",
      marginLeft: "auto",
    },
    controlLabel: {
      color: colors.sessionAccent,
      fontSize: 12,
      fontWeight: "600",
    },
    statusText: { color: colors.sessionMeta, fontSize: 11, lineHeight: 16 },
    context: { flexShrink: 1, marginLeft: "auto" },
    suggestions: {
      maxHeight: 180,
      flexGrow: 0,
      backgroundColor: colors.sessionField,
      borderRadius: 10,
    },
    suggestionList: { padding: 4 },
    suggestion: {
      minHeight: 52,
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    command: {
      color: colors.sessionAccent,
      fontSize: 14,
      fontWeight: "600",
      minWidth: 64,
    },
    suggestionBody: { flex: 1, gap: 2 },
    suggestionLabel: {
      color: colors.sessionText,
      fontSize: 13,
      fontWeight: "500",
    },
    row: { flexDirection: "row", alignItems: "flex-end", gap: 6 },
    drawer: { flexGrow: 0 },
    key: {
      minWidth: 44,
      minHeight: 44,
      paddingHorizontal: 10,
      borderRadius: 10,
      backgroundColor: colors.sessionField,
      alignItems: "center",
      justifyContent: "center",
    },
    keyText: { color: colors.sessionAccent, fontSize: 15, fontWeight: "600" },
    primary: { backgroundColor: colors.sessionAccent },
    primaryText: { color: colors.sessionField },
    field: {
      flex: 1,
      flexDirection: "row",
      alignItems: "flex-end",
      backgroundColor: colors.sessionField,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.sessionLine,
    },
    terminal: {
      color: colors.sessionAccent,
      fontWeight: "600",
      fontSize: 14,
      paddingLeft: 8,
      lineHeight: 44,
    },
    draft: {
      flex: 1,
      minHeight: 44,
      maxHeight: 96,
      paddingLeft: 10,
      paddingRight: 2,
      paddingTop: 11,
      paddingBottom: 10,
      fontSize: 16,
      color: colors.sessionText,
      textAlignVertical: "top",
    },
    toggle: {
      minWidth: 44,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    toggleText: {
      fontSize: 13,
      fontWeight: "500",
      color: colors.sessionAccent,
    },
    feedback: { color: colors.sessionReady, fontSize: 13, textAlign: "center" },
    disabled: { opacity: 0.45 },
    pressed: { opacity: 0.65 },
  }),
);
