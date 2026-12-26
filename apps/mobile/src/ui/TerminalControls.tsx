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
import { BoardIcon } from "./BoardIcon.tsx";
import { CommandSheet } from "./CommandSheet.tsx";

const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;
const extraKeys: [HerdrKey, string][] = [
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
  history = false,
  manualDialog,
  optionCount,
  menuOpen = false,
  status = {},
  switchSession,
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
  history?: boolean;
  manualDialog: boolean;
  optionCount?: number;
  menuOpen?: boolean;
  status?: SessionStatus;
  switchSession?: {
    disabled: boolean;
    open(): void;
    previous?: { title: string; open(): void };
  };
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
    if (menuOpen || manualDialog) setExpanded(true);
  }, [menuOpen, manualDialog]);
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
    sendIcon = false,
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
        sendIcon && styles.sendTarget,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      {sendIcon ? (
        <View style={[styles.sendCircle, disabled && styles.inactive]}>
          <BoardIcon name="send" size={22} color={colors.sessionDock} />
        </View>
      ) : (
        <Text style={[styles.keyText, primary && styles.primaryText]}>
          {label}
        </Text>
      )}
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
  const hint =
    history || !ready
      ? "写草稿…"
      : action.terminal
        ? "终端输入…"
        : action.working
          ? "先写草稿…"
          : "发送消息…";
  const numbered = manualDialog && optionCount;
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
      {expanded &&
        supportsSlashCommands(agent) &&
        !manualDialog &&
        !menuOpen && (
          <View style={styles.sessionStatus}>
            <Text numberOfLines={1} style={[styles.statusText, styles.summary]}>
              {[status.model, status.effort, status.context]
                .filter(Boolean)
                .join(" · ") || "终端按键"}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="打开会话操作面板"
              onPress={() => {
                Keyboard.dismiss();
                setCommandsOpen(true);
              }}
              style={styles.commandButton}
            >
              <Text style={styles.controlLabel}>快捷命令</Text>
            </Pressable>
          </View>
        )}
      {expanded ? (
        <ScrollView
          key={numbered ? "options" : "normal"}
          horizontal
          style={styles.drawer}
          keyboardShouldPersistTaps="always"
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.row}
        >
          {supportsInput &&
            button(
              "Esc",
              "发送 Esc",
              !keyReady,
              () => void pressKey("esc", "Esc"),
            )}
          {supportsInput && numbered
            ? digits
                .slice(0, numbered)
                .map((digit) =>
                  button(
                    digit,
                    `发送数字 ${digit} 到终端`,
                    !keyReady,
                    () => void pressKey(digit, digit),
                  ),
                )
            : null}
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
            extraKeys
              .filter(([key]) => !numbered || !/^\d$/.test(key))
              .map(([key, label]) =>
                button(
                  label,
                  `发送 ${label} 按键`,
                  !keyReady,
                  () => void pressKey(key, label),
                ),
              )}
        </ScrollView>
      ) : null}
      <View style={styles.composeRow}>
        {switchSession && !manualDialog && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="切换会话"
            accessibilityHint={
              switchSession.previous
                ? "长按回到 " + switchSession.previous.title
                : undefined
            }
            disabled={switchSession.disabled}
            onPress={switchSession.open}
            onLongPress={switchSession.previous?.open}
            style={({ pressed }) => [
              styles.toggle,
              (pressed || switchSession.disabled) && styles.disabled,
            ]}
          >
            <View style={styles.sessionButton}>
              <BoardIcon name="sessions" size={23} color={colors.sessionText} />
            </View>
          </Pressable>
        )}
        <View style={styles.field}>
          {attachments && !manualDialog ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="添加图片"
              disabled={!attachments.enabled || !!sending}
              style={({ pressed }) => [
                styles.toggle,
                (!attachments.enabled || !!sending || pressed) &&
                  styles.disabled,
              ]}
              onPress={attachments.onAdd}
            >
              <BoardIcon name="plus" size={22} color={colors.sessionText} />
            </Pressable>
          ) : null}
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
            style={[
              styles.draft,
              !action.terminal &&
                (!attachments || manualDialog) &&
                styles.indent,
            ]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              expanded ? "收起终端按键" : "展开终端按键与快捷命令"
            }
            accessibilityState={{ expanded }}
            onPress={() => setExpanded(!expanded)}
            style={styles.toggle}
          >
            <BoardIcon
              name={expanded ? "chevron" : "keyboard"}
              color={expanded ? colors.sessionAccent : colors.sessionMeta}
              size={22}
            />
          </Pressable>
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
              action.enter
                ? void pressKey("enter", "回车")
                : void submit(draft),
            !action.enter,
            !justSent &&
              !action.enter &&
              !action.command &&
              !action.terminal &&
              !(attachments?.count && !attachments.ready),
          )}
        </View>
      </View>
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
    summary: { flex: 1 },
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
    composeRow: { flexDirection: "row", alignItems: "flex-end", gap: 5 },
    sessionButton: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.sessionLine + "66",
    },
    sendTarget: { paddingHorizontal: 0, backgroundColor: "transparent" },
    sendCircle: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: colors.sessionAccent,
      alignItems: "center",
      justifyContent: "center",
    },
    inactive: { backgroundColor: colors.sessionMeta },
    indent: { paddingLeft: 15 },
    row: { flexDirection: "row", alignItems: "flex-end", gap: 6 },
    drawer: { flexGrow: 0 },
    key: {
      minWidth: 44,
      minHeight: 44,
      paddingHorizontal: 10,
      borderRadius: 22,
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
      borderRadius: 23,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.sessionLine,
    },
    terminal: {
      color: colors.sessionAccent,
      fontWeight: "600",
      fontSize: 14,
      paddingLeft: 10,
      paddingRight: 5,
      lineHeight: 44,
    },
    draft: {
      flex: 1,
      minHeight: 44,
      maxHeight: 96,
      paddingLeft: 0,
      paddingRight: 0,
      paddingTop: 12,
      paddingBottom: 10,
      fontSize: 15,
      color: colors.sessionText,
      textAlignVertical: "top",
    },
    toggle: {
      minWidth: 44,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },

    feedback: { color: colors.sessionReady, fontSize: 13, textAlign: "center" },
    disabled: { opacity: 0.45 },
    pressed: { opacity: 0.65 },
  }),
);
