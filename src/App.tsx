import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Alert,
  AppState,
  FlatList,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  SectionList,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { fetch as nativeFetch } from "expo/fetch";
import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import * as Network from "expo-network";
import * as Clipboard from "expo-clipboard";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { imageAtPath, type SessionImage } from "./herdr/images.ts";
import { nextHistorySize } from "./herdr/scrollback.ts";
import { HerdrController } from "./herdr/controller.ts";
import type {
  HerdrAgent,
  HerdrKey,
  HerdrMenuInput,
} from "./herdr/contracts.ts";
import { parseAnsi } from "./vendor/collie/ansi.ts";
import { readInteractionMenu } from "./herdr/interactionMenu.ts";
import {
  WorkspacePreferences,
  terminalPreferenceKey,
} from "./herdr/preferences.ts";
import {
  StatusBoard,
  statusTitles,
  type StatusCounts,
  type StatusFilter,
} from "./ui/StatusBoard.tsx";
import { AgentCard } from "./ui/AgentCard.tsx";
import { SessionSwitcher } from "./ui/SessionSwitcher.tsx";
import {
  boardSections,
  sessionCapabilities,
  machineOf,
  machinesOf,
  titleOf,
} from "./herdr/presentation.ts";
import { AnswerDock } from "./ui/AnswerDock.tsx";
import { TerminalControls } from "./ui/TerminalControls.tsx";
import { SessionHeader } from "./ui/SessionHeader.tsx";
import { SessionMenu } from "./ui/SessionMenu.tsx";
import { TerminalOutput } from "./ui/TerminalOutput.tsx";
import { statusLabels } from "./ui/theme.ts";
import { AppThemeProvider, themedStyles } from "./ui/AppTheme.tsx";
import { ConnectionSettings } from "./ui/ConnectionSettings.tsx";
import { AppearanceSettings } from "./ui/AppearanceSettings.tsx";
import { SessionAppearanceSheet } from "./ui/SessionAppearanceSheet.tsx";
import { MenuDock } from "./ui/MenuDock.tsx";
import { readSessionStatus } from "./ui/sessionStatus.ts";
import { makeAttachmentDrafts } from "./native/attachments.ts";
import { useAttachments } from "./ui/AttachmentTray.tsx";
import { attachmentIsReady } from "./herdr/attachmentDrafts.ts";
import { delay } from "./herdr/delay.ts";
import { SessionFilesSheet } from "./ui/SessionFilesSheet.tsx";

function makeController() {
  return new HerdrController({
    fetch: nativeFetch,
    newID: () => Crypto.randomUUID(),
    secrets: {
      read: (key) => SecureStore.getItemAsync(key),
      write: (key, value) =>
        SecureStore.setItemAsync(key, value, {
          keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        }),
      remove: (key) => SecureStore.deleteItemAsync(key),
    },
    data: {
      read: (key) => AsyncStorage.getItem(key),
      write: (key, value) => AsyncStorage.setItem(key, value),
      remove: (key) => AsyncStorage.removeItem(key),
    },
  });
}

function Button({
  label,
  onPress,
  disabled = false,
  primary = false,
}: {
  label: string;
  onPress(): void;
  disabled?: boolean;
  primary?: boolean;
}) {
  const { styles } = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        primary && styles.primaryButton,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.buttonText, primary && styles.primaryText]}>
        {label}
      </Text>
    </Pressable>
  );
}

function Client({ preferences }: { preferences: WorkspacePreferences }) {
  const { colors, scheme, styles } = useStyles();
  const insets = useSafeAreaInsets();
  const [controller] = useState(makeController);
  const [attachmentDrafts] = useState(makeAttachmentDrafts);
  useEffect(() => {
    void attachmentDrafts.load();
  }, [attachmentDrafts]);
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
  );
  const prefs = useSyncExternalStore(
    preferences.subscribe,
    preferences.getSnapshot,
  );
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [switcher, setSwitcher] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [machine, setMachine] = useState("全部");
  const [tab, setTab] = useState<"agents" | "machines">("agents");
  const [fontSize, setFontSize] = useState(13);
  const [settings, setSettings] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sessionMenu, setSessionMenu] = useState(false);
  const [viewer, setViewer] = useState<{
    path?: string;
    image?: SessionImage;
  } | null>(null);
  const [wrapOutput, setWrapOutput] = useState(true);
  const [focused, setFocused] = useState(false);
  const [manualMenu, setManualMenu] = useState(false);
  const [operationError, setOperationError] = useState<string | null>(null);
  const profileId = state.profileId;
  const activeProfile = state.profiles.find(
    (profile) => profile.id === profileId,
  );
  const selectedID = state.selected?.terminal_id;
  const preferenceKey =
    selectedID && profileId
      ? terminalPreferenceKey(profileId, selectedID)
      : null;
  const draft = preferenceKey ? (prefs.drafts[preferenceKey] ?? "") : "";
  useEffect(() => {
    setViewer(null);
  }, [preferenceKey]);
  const appearanceOf = (agent: HerdrAgent) =>
    profileId
      ? prefs.appearances[terminalPreferenceKey(profileId, agent.terminal_id)]
      : undefined;
  const pinned = useMemo(
    () =>
      new Set(
        (state.snapshot?.agents ?? [])
          .filter(
            (agent) =>
              profileId &&
              prefs.pinned.includes(
                terminalPreferenceKey(profileId, agent.terminal_id),
              ),
          )
          .map((agent) => agent.terminal_id),
      ),
    [state.snapshot, profileId, prefs.pinned],
  );
  const machines = machinesOf(state.snapshot);
  const allSections = useMemo(
    () => boardSections(state.snapshot?.agents ?? [], machine, query, pinned),
    [state.snapshot, machine, query, pinned],
  );
  const counts: StatusCounts = {
    blocked: 0,
    working: 0,
    done: 0,
    idle: 0,
    unknown: 0,
  };
  for (const section of allSections)
    counts[section.status] = section.data.length;
  const sections =
    statusFilter === "all"
      ? allSections
      : allSections.filter((section) => section.status === statusFilter);
  const visibleCount = sections.reduce(
    (sum, section) => sum + section.data.length,
    0,
  );
  const hasFilters =
    Boolean(query.trim()) || machine !== "全部" || statusFilter !== "all";
  const clearFilters = () => {
    Keyboard.dismiss();
    setQuery("");
    setMachine("全部");
    setStatusFilter("all");
  };
  const orderedAgents = useMemo(
    () =>
      boardSections(state.snapshot?.agents ?? [], "全部", "", pinned).flatMap(
        (section) => section.data,
      ),
    [state.snapshot, pinned],
  );
  const selectedIndex = orderedAgents.findIndex(
    (agent) => agent.terminal_id === selectedID,
  );
  const openAgent = (agent: HerdrAgent) => {
    Keyboard.dismiss();
    setCopied(false);
    controller.select(agent);
    setSwitcher(false);
    setPaletteOpen(false);
    setSessionMenu(false);
  };
  const togglePin = (agent: HerdrAgent) => {
    if (profileId)
      preferences.togglePin(
        terminalPreferenceKey(profileId, agent.terminal_id),
      );
  };

  // Load the active connection before polling.
  useEffect(() => {
    void controller.load();
  }, [controller, preferences]);

  // Events invalidate facts immediately; screen polling remains necessary since
  // Core fact events don't carry terminal output bytes. Both stop in background.
  useEffect(() => {
    if (!profileId || settings) return;
    let disposed = false;
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let eventRequest: AbortController | undefined;
    let eventConnected = false;
    let generation = 0;
    const pause = () => {
      ++generation;
      request?.abort();
      eventRequest?.abort();
      eventRequest = undefined;
      eventConnected = false;
      clearTimeout(timer);
    };
    const watch = async (current: number) => {
      const watchRequest = new AbortController();
      eventRequest = watchRequest;
      let cursor = "";
      try {
        while (
          !disposed &&
          current === generation &&
          !watchRequest.signal.aborted
        ) {
          try {
            const notice = await controller.waitForChanges(
              cursor,
              watchRequest.signal,
            );
            if (!notice) break;
            eventConnected = notice.connected;
            if (!notice.connected) throw new Error("Event stream unavailable");
            cursor = notice.cursor;
            if (notice.changed)
              await controller.syncAfterChange(watchRequest.signal, 200);
          } catch {
            eventConnected = false;
            cursor = "";
            if (!watchRequest.signal.aborted)
              await controller.sync(watchRequest.signal);
            await delay(5_000, watchRequest.signal);
          }
        }
      } finally {
        if (eventRequest === watchRequest) {
          eventRequest = undefined;
          eventConnected = false;
        }
      }
    };
    const tick = async (current: number) => {
      if (
        disposed ||
        current !== generation ||
        AppState.currentState !== "active"
      )
        return;
      request = new AbortController();
      await controller.sync(request.signal);
      if (
        !disposed &&
        current === generation &&
        AppState.currentState === "active"
      ) {
        if (
          !eventRequest &&
          controller
            .getSnapshot()
            .snapshot?.capabilities?.includes("terminal-events-v1")
        )
          void watch(current);
        timer = setTimeout(
          () => void tick(current),
          controller.getSnapshot().phase === "offline"
            ? 10_000
            : selectedID
              ? 2_000
              : eventConnected &&
                  !controller
                    .getSnapshot()
                    .snapshot?.capabilities?.includes("rex-v1")
                ? 30_000
                : 5_000,
        );
      }
    };
    const wake = () => {
      pause();
      void tick(generation);
    };
    const appState = AppState.addEventListener("change", (value) =>
      value === "active" ? wake() : pause(),
    );
    const network = Network.addNetworkStateListener(wake);
    wake();
    return () => {
      disposed = true;
      pause();
      appState.remove();
      network.remove();
    };
  }, [profileId, selectedID, controller, settings]);

  const refresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    void controller
      .sync(new AbortController().signal)
      .finally(() => setRefreshing(false));
  };
  const selected = state.selected;
  const capabilities = sessionCapabilities(state);
  const supportsImages = capabilities.includes("terminal-images-v1");
  const loadPreview = useCallback(
    async (path: string, signal: AbortSignal) => {
      const file = imageAtPath(await controller.listFiles(signal), path);
      if (!file) throw new Error("请打开图片列表选择文件。");
      return controller.readImage(file.id, signal);
    },
    [controller],
  );
  const openImage = useCallback(
    (path: string, image?: SessionImage) => {
      Keyboard.dismiss();
      controller.holdOutput();
      setViewer({ path, image });
    },
    [controller],
  );
  const liveRuns = useMemo(() => parseAnsi(state.output), [state.output]);
  const sessionStatus = useMemo(
    () => readSessionStatus(selected?.agent ?? null, liveRuns),
    [selected?.agent, liveRuns],
  );
  const touchMenu = capabilities.includes("terminal-menu-v1")
    ? state.menu
    : null;
  const menuOpen = useMemo(
    () =>
      Boolean(
        touchMenu ||
        (!state.dialog &&
          readInteractionMenu(selected?.agent ?? null, liveRuns)),
      ),
    [selected?.agent, liveRuns, touchMenu, state.dialog],
  );
  const holdOutput = useCallback(() => controller.holdOutput(), [controller]);
  useEffect(() => {
    setManualMenu(false);
    setOperationError(null);
  }, [preferenceKey, touchMenu?.id, state.dialog?.id]);
  const supportsInput = Boolean(capabilities.includes("terminal-input-v1"));
  const attachments = useAttachments(
    attachmentDrafts,
    preferenceKey ?? "unselected",
    controller,
    prefs.ready && Boolean(selected?.agent) && !state.busy,
  );
  const controlsReady =
    state.phase === "ready" &&
    !state.pending &&
    !state.busy &&
    state.inputReady &&
    state.history === null &&
    !state.loadingHistory;
  const refreshScreen = () =>
    void controller.sync(new AbortController().signal);
  const send = async (
    text: string,
    terminal: boolean,
    preserveDraft = false,
  ) => {
    if (!preferenceKey || !controlsReady) return false;
    if (
      controller.getSnapshot().selected?.terminal_id !== selectedID ||
      controller.getSnapshot().profileId !== profileId
    )
      return false;
    const files = attachmentDrafts.getSnapshot().drafts[preferenceKey] ?? [];
    if (
      files.length &&
      (terminal ||
        !files.every((file) =>
          attachmentIsReady(file, state.snapshot?.gateway_id),
        ))
    )
      return false;
    const signal = new AbortController().signal;
    const submitted = terminal
      ? await controller.input(text, signal)
      : await controller.send(
          text,
          signal,
          files.map((file) => file.receipt!.upload_id),
        );
    if (
      submitted &&
      !preserveDraft &&
      preferences.getSnapshot().drafts[preferenceKey] === text
    )
      preferences.setDraft(preferenceKey, "");
    if (submitted) refreshScreen();
    if (submitted)
      attachmentDrafts.clearSent(
        preferenceKey,
        files.map((file) => file.id),
      );
    return submitted;
  };
  const [keyboardDialog, setKeyboardDialog] = useState<string | null>(null);
  const [answered, setAnswered] = useState<{
    id: string;
    label: string;
  } | null>(null);
  const touchDialog =
    state.dialog && capabilities.includes("touch-dialog-v1")
      ? state.dialog
      : null;
  const showDialogKeyboard = Boolean(
    touchDialog && keyboardDialog === touchDialog.id,
  );
  const chooseAnswer = async (optionID: string) => {
    const dialog = touchDialog;
    if (!controlsReady || !dialog || answered?.id === dialog.id) return;
    Keyboard.dismiss();
    setOperationError(null);
    const sent = await controller.answer(
      dialog.id,
      optionID,
      new AbortController().signal,
    );
    if (sent)
      setAnswered({
        id: dialog.id,
        label: dialog.options.find((o) => o.id === optionID)?.label ?? "",
      });
    if (sent) refreshScreen();
    else
      setOperationError(
        controller.getSnapshot().pending
          ? "操作结果未确认，请先核对终端输出。"
          : (controller.getSnapshot().error ?? "提示已变化，请重新选择。"),
      );
  };
  const isHistory = state.history !== null;
  const inlinePrompt =
    !focused && !isHistory && Boolean(touchMenu || touchDialog);
  const manualPrompt = touchMenu ? manualMenu : showDialogKeyboard;
  const supportsHistory = capabilities.includes("terminal-history-v1");
  const prefetch = Boolean(
    selectedID && supportsHistory && state.output && !isHistory,
  );
  useEffect(() => {
    if (!prefetch) return;
    const request = new AbortController();
    void controller.prefetchHistory(request.signal);
    return () => request.abort();
  }, [controller, selectedID, prefetch]);
  const nextPage = supportsHistory
    ? nextHistorySize(isHistory ? state.historyLines : state.context ? 200 : 0)
    : null;
  const loadHistory = () => {
    Keyboard.dismiss();
    if (nextPage)
      void controller.readHistory(nextPage, new AbortController().signal);
  };
  const returnLive = () => {
    controller.returnToLive();
    refreshScreen();
  };
  const pressKey = async (key: HerdrKey) => {
    if (!controlsReady) return false;
    const sent = await controller.keys([key], new AbortController().signal);
    if (sent) refreshScreen();
    return sent;
  };
  const actOnMenu = async (choice: HerdrMenuInput["choice"]) => {
    if (!touchMenu || !controlsReady) return;
    Keyboard.dismiss();
    setOperationError(null);
    if (
      await controller.menuAction(
        touchMenu.id,
        choice,
        new AbortController().signal,
      )
    )
      refreshScreen();
    else
      setOperationError(
        controller.getSnapshot().pending
          ? "操作结果未确认，请先核对终端输出。"
          : (controller.getSnapshot().error ?? "选项已变化，请重新选择。"),
      );
  };

  return (
    <SafeAreaView
      style={[
        styles.safe,
        selected && !settings && { backgroundColor: colors.sessionBar },
      ]}
      edges={["top", "bottom", "left", "right"]}
    >
      {selected && !settings && !isHistory && !focused ? (
        <View
          pointerEvents="none"
          style={[styles.dockInset, { height: insets.bottom }]}
        />
      ) : null}
      <StatusBar
        barStyle={scheme === "dark" ? "light-content" : "dark-content"}
      />
      <KeyboardAvoidingView
        style={styles.fill}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        {selected && !settings ? (
          <SessionHeader
            agent={selected}
            online={state.phase === "ready"}
            busy={state.busy}
            focused={focused}
            onBack={() => {
              Keyboard.dismiss();
              controller.select(null);
              setFocused(false);
              setCopied(false);
            }}
            onSwitch={() => setSwitcher(true)}
            onMore={() => {
              Keyboard.dismiss();
              if (focused) setFocused(false);
              else setSessionMenu(true);
            }}
          />
        ) : (
          <>
            <View style={styles.header}>
              <Text style={styles.brand}>
                {settings ? "设置" : "AgentPocket"}
              </Text>
              {profileId && (
                <Button
                  label={settings ? "返回" : "设置"}
                  onPress={() => {
                    Keyboard.dismiss();
                    setSettings(!settings);
                  }}
                  disabled={state.busy}
                />
              )}
            </View>
            {!settings && (
              <View style={styles.connectionLine}>
                <View
                  style={[
                    styles.dot,
                    {
                      backgroundColor:
                        state.phase === "ready"
                          ? colors.done
                          : state.phase === "offline"
                            ? colors.blocked
                            : colors.muted,
                    },
                  ]}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="查看连接配置"
                  disabled={state.busy}
                  onPress={() => setSettings(true)}
                  style={styles.connectionDetails}
                >
                  <Text numberOfLines={1} style={styles.connectionName}>
                    {state.phase === "loading"
                      ? "正在读取连接…"
                      : activeProfile
                        ? `${activeProfile.name} · ${state.phase === "ready" ? "已连接" : "离线"}`
                        : "连接你的电脑"}
                  </Text>
                  {activeProfile && (
                    <Text numberOfLines={1} style={styles.meta}>
                      {activeProfile.origin}
                    </Text>
                  )}
                </Pressable>
                {profileId ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={refresh}
                    disabled={state.busy || refreshing}
                    style={styles.refresh}
                  >
                    <Text style={styles.secondary}>
                      {refreshing ? "刷新中…" : "刷新"}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            )}
          </>
        )}
        {state.error && !selected ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {state.error}
          </Text>
        ) : null}

        {prefs.error ? (
          <Text accessibilityRole="alert" style={styles.error}>
            {prefs.error}
          </Text>
        ) : null}
        {!profileId || settings ? (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.form}
          >
            <ConnectionSettings
              controller={controller}
              onConnected={() => {
                controller.select(null);
                setStatusFilter("all");
                setQuery("");
                setMachine("全部");
                setTab("agents");
                setSwitcher(false);
                setAnswered(null);
                setKeyboardDialog(null);
                setFocused(false);
                setCopied(false);
                setSettings(false);
              }}
            />
            <AppearanceSettings
              value={prefs.theme}
              disabled={!prefs.ready}
              onChange={(mode) => preferences.setTheme(mode)}
            />
          </ScrollView>
        ) : selected ? (
          <>
            {focused && (touchDialog || touchMenu) && !isHistory ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setFocused(false)}
                style={styles.focusNotice}
              >
                <Text style={styles.attentionLabel}>
                  有提示等待处理 · 点此退出专注阅读
                </Text>
              </Pressable>
            ) : null}
            <TerminalOutput
              key={preferenceKey}
              text={state.history ?? state.context + state.output}
              liveRuns={!isHistory && !state.context ? liveRuns : undefined}
              fontSize={fontSize}
              onFont={setFontSize}
              imageLoader={supportsImages ? loadPreview : undefined}
              onImage={supportsImages ? openImage : undefined}
              wrap={wrapOutput}
              history={{
                reading: isHistory,
                showResume: focused,
                changed: state.historyChanged,
                loading: state.loadingHistory,
                error: state.historyError,
                canLoad: Boolean(nextPage && !state.historyExhausted),
                canHold: Boolean(state.output && !state.busy && !state.pending),
                onHold: holdOutput,
                onMore: loadHistory,
                onResume: returnLive,
              }}
              appearance={
                preferenceKey ? prefs.appearances[preferenceKey] : undefined
              }
            />
            {inlinePrompt ? (
              <ScrollView
                key={touchMenu?.id ?? touchDialog?.id}
                style={styles.inlineInteraction}
                contentContainerStyle={styles.interactionContent}
                keyboardShouldPersistTaps="handled"
                alwaysBounceVertical={false}
              >
                {operationError && !state.pending && !state.error && (
                  <Text accessibilityRole="alert" style={styles.error}>
                    {operationError}
                  </Text>
                )}
                {touchMenu ? (
                  <MenuDock
                    key={touchMenu.id}
                    nativeApply={Boolean(
                      capabilities.includes("terminal-menu-apply-v1"),
                    )}
                    menu={touchMenu}
                    disabled={!controlsReady}
                    busy={state.busy}
                    manual={manualMenu}
                    onManual={() => {
                      Keyboard.dismiss();
                      setManualMenu(!manualMenu);
                    }}
                    onAction={(choice) => void actOnMenu(choice)}
                  />
                ) : touchDialog ? (
                  <AnswerDock
                    key={touchDialog.id}
                    dialog={touchDialog}
                    disabled={!controlsReady || answered?.id === touchDialog.id}
                    busy={state.busy}
                    sent={
                      answered?.id === touchDialog.id ? answered.label : null
                    }
                    onChoose={(option) => void chooseAnswer(option)}
                    showKeyboard={showDialogKeyboard}
                    onKeyboard={() => {
                      Keyboard.dismiss();
                      setKeyboardDialog(
                        showDialogKeyboard ? null : touchDialog.id,
                      );
                    }}
                  />
                ) : null}
              </ScrollView>
            ) : null}
            {!focused ? (
              <View style={styles.composer}>
                {state.pending && !state.busy ? (
                  <View style={styles.pending}>
                    <Text style={styles.secondary}>
                      上次发送结果未确认，请先核对输出，App 不会自动重发。
                    </Text>
                    <Button
                      label="已核对输出"
                      disabled={state.busy}
                      onPress={() =>
                        Alert.alert(
                          "已核对发送结果？",
                          "确认后可继续发送，不会重发上条消息。",
                          [
                            { text: "取消", style: "cancel" },
                            {
                              text: "确认",
                              onPress: () => void controller.acknowledge(),
                            },
                          ],
                        )
                      }
                    />
                  </View>
                ) : null}
                {isHistory && (
                  <View style={styles.readingNotice}>
                    <Text style={[styles.secondary, { flexShrink: 1 }]}>
                      {touchMenu || touchDialog
                        ? "有提示待处理"
                        : state.historyChanged
                          ? "有新输出 · 正在查看历史"
                          : "正在查看历史 · 可继续写草稿"}
                    </Text>
                    <Button
                      label="回到最新"
                      onPress={() => {
                        Keyboard.dismiss();
                        setManualMenu(false);
                        setKeyboardDialog(null);
                        returnLive();
                      }}
                    />
                  </View>
                )}
                {state.error && !state.pending && (
                  <View style={styles.readingNotice}>
                    <Text
                      accessibilityLiveRegion="polite"
                      style={[styles.secondary, { flex: 1 }]}
                    >
                      {state.phase === "offline"
                        ? "连接暂时中断，草稿可继续编辑。"
                        : state.error}
                    </Text>
                    <Button
                      label={state.phase === "offline" ? "重连" : "刷新"}
                      onPress={refreshScreen}
                    />
                  </View>
                )}
                {(!inlinePrompt || manualPrompt) && (
                  <TerminalControls
                    key={preferenceKey}
                    agent={selected}
                    draft={draft}
                    ready={prefs.ready && controlsReady}
                    editing={prefs.ready}
                    manualDialog={
                      !isHistory &&
                      (showDialogKeyboard ||
                        (menuOpen && (!touchMenu || manualMenu)))
                    }
                    menuOpen={menuOpen}
                    status={sessionStatus}
                    supportsInput={supportsInput}
                    attachments={
                      selected.agent &&
                      capabilities.includes("terminal-attachments-v1")
                        ? attachments
                        : undefined
                    }
                    onDraft={(value) => {
                      if (preferenceKey)
                        preferences.setDraft(preferenceKey, value);
                    }}
                    onKey={pressKey}
                    onSend={send}
                  />
                )}
              </View>
            ) : null}
          </>
        ) : (
          <>
            <View style={styles.boardHeading}>
              <Text style={styles.heading}>
                {tab === "machines" ? "机器" : "工作台"}
              </Text>
              <Text style={styles.secondary}>
                {state.phase === "offline" && state.snapshot
                  ? "上次同步 · "
                  : ""}
                {state.snapshot?.agents.length ?? 0} 个会话 · {machines.length}{" "}
                台机器
              </Text>
            </View>
            {state.phase === "ready" &&
            state.snapshot?.offline_backends?.length ? (
              <Text style={styles.secondary}>
                {state.snapshot.offline_backends.join("、")}{" "}
                暂时离线，恢复后会自动显示会话。
              </Text>
            ) : null}
            {tab === "machines" ? (
              <FlatList
                data={machines}
                keyExtractor={(item) => item.name}
                contentContainerStyle={styles.list}
                refreshing={refreshing}
                onRefresh={refresh}
                ListEmptyComponent={
                  <Text style={styles.empty}>同步后显示机器状态。</Text>
                }
                renderItem={({ item }) => (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setMachine(item.name);
                      setStatusFilter("all");
                      setTab("agents");
                    }}
                    style={styles.card}
                  >
                    <View style={styles.row}>
                      <Text style={styles.cardTitle}>{item.name}</Text>
                      <Text
                        style={[
                          styles.status,
                          {
                            color:
                              item.state === "connected"
                                ? colors.done
                                : colors.blocked,
                          },
                        ]}
                      >
                        {item.state === "connected"
                          ? "已连接"
                          : item.state === "unreachable"
                            ? "无法连接"
                            : item.state}
                      </Text>
                    </View>
                    <Text style={styles.meta}>
                      {state.snapshot?.agents.filter(
                        (agent) => machineOf(agent) === item.name,
                      ).length ?? 0}{" "}
                      个会话
                    </Text>
                    {item.why ? (
                      <Text style={styles.secondary}>{item.why}</Text>
                    ) : null}
                  </Pressable>
                )}
              />
            ) : (
              <SectionList
                sections={sections}
                keyExtractor={(item) => item.terminal_id}
                contentContainerStyle={styles.boardList}
                stickySectionHeadersEnabled={false}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                refreshing={refreshing}
                onRefresh={refresh}
                ListHeaderComponent={
                  <>
                    <StatusBoard
                      counts={counts}
                      value={statusFilter}
                      onChange={setStatusFilter}
                    />
                    <View style={styles.searchArea}>
                      <TextInput
                        accessibilityLabel="搜索会话"
                        value={query}
                        onChangeText={setQuery}
                        placeholder="搜索项目、Agent、机器或后端"
                        placeholderTextColor={colors.muted}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardAppearance={scheme}
                        clearButtonMode="while-editing"
                        returnKeyType="search"
                        onSubmitEditing={Keyboard.dismiss}
                        style={styles.input}
                      />
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.filters}
                      >
                        {["全部", ...machines.map((item) => item.name)].map(
                          (name) => (
                            <Button
                              key={name}
                              label={name === "全部" ? "全部机器" : name}
                              primary={machine === name}
                              onPress={() => setMachine(name)}
                            />
                          ),
                        )}
                      </ScrollView>
                    </View>
                    <View style={styles.results}>
                      <Text
                        accessibilityLiveRegion="polite"
                        style={styles.meta}
                      >
                        {hasFilters
                          ? `筛选结果 · ${visibleCount} 个会话`
                          : "全部会话 · 优先显示需要处理的任务"}
                      </Text>
                      {hasFilters && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="清除搜索、机器和状态筛选"
                          onPress={clearFilters}
                          style={styles.clearFilters}
                        >
                          <Text style={styles.clearLabel}>清除筛选</Text>
                        </Pressable>
                      )}
                    </View>
                  </>
                }
                ListEmptyComponent={
                  <View style={styles.emptyState}>
                    <Text style={styles.emptyTitle}>
                      {state.phase === "offline"
                        ? "暂时无法同步会话"
                        : hasFilters
                          ? "没有匹配的会话"
                          : "还没有会话"}
                    </Text>
                    <Text style={styles.secondary}>
                      {state.phase === "offline"
                        ? "确认手机与电脑已连接对应的 NetBird 网络，电脑端服务正在运行，然后重新连接。"
                        : hasFilters
                          ? "试试其他关键词，或清除筛选查看全部会话。"
                          : "在电脑上打开一个终端会话，再刷新这里。"}
                    </Text>
                    <Button
                      label={
                        state.phase === "offline"
                          ? "重新连接"
                          : hasFilters
                            ? "查看全部会话"
                            : "刷新会话"
                      }
                      disabled={state.busy || refreshing}
                      onPress={
                        state.phase === "offline"
                          ? refresh
                          : hasFilters
                            ? clearFilters
                            : refresh
                      }
                    />
                  </View>
                }
                renderSectionHeader={({ section }) => (
                  <View style={styles.sectionHeader}>
                    <View
                      style={[
                        styles.dot,
                        { backgroundColor: colors[section.status] },
                      ]}
                    />
                    <Text style={styles.sectionTitle}>
                      {statusTitles[section.status]}
                    </Text>
                    <Text style={styles.meta}>{section.data.length}</Text>
                  </View>
                )}
                renderItem={({ item }) => (
                  <View style={styles.boardItem}>
                    <AgentCard
                      agent={item}
                      appearance={appearanceOf(item)}
                      pinned={pinned.has(item.terminal_id)}
                      disabled={state.busy || !prefs.ready}
                      onPin={() => togglePin(item)}
                      onOpen={() => openAgent(item)}
                    />
                  </View>
                )}
              />
            )}
            <View style={styles.bottomNav}>
              <View style={styles.navItem}>
                <Button
                  label="工作台"
                  primary={tab === "agents"}
                  onPress={() => setTab("agents")}
                />
              </View>
              <View style={styles.navItem}>
                <Button
                  label={`机器 · ${machines.length}`}
                  primary={tab === "machines"}
                  onPress={() => setTab("machines")}
                />
              </View>
            </View>
          </>
        )}
        {viewer && selected && !settings ? (
          <SessionFilesSheet
            key={preferenceKey}
            controller={controller}
            initialPath={viewer.path}
            initialImage={viewer.image}
            onClose={() => setViewer(null)}
          />
        ) : null}
        {sessionMenu && selected && !settings ? (
          <SessionMenu
            onClose={() => setSessionMenu(false)}
            fontSize={fontSize}
            onFont={(delta) =>
              setFontSize((size) => Math.max(10, Math.min(22, size + delta)))
            }
            items={[
              ...(selected.backend === "rex"
                ? []
                : [
                    {
                      label: "会话图片",
                      detail: capabilities.includes("terminal-images-v1")
                        ? "查看、缩放和保存会话中的图片"
                        : "需要新版电脑端服务和支持图片读取的 Core",
                      disabled:
                        !capabilities.includes("terminal-images-v1") ||
                        state.phase !== "ready",
                      onPress: () => {
                        Keyboard.dismiss();
                        setViewer({});
                      },
                    },
                  ]),
              ...(supportsHistory
                ? [
                    {
                      label: isHistory ? "回到最新输出" : "查看历史",
                      detail: isHistory
                        ? "继续跟随实时终端"
                        : "向上滚动也可以直接回看",
                      disabled: !state.output || state.pending || state.busy,
                      onPress: isHistory ? returnLive : loadHistory,
                    },
                  ]
                : []),
              {
                label: wrapOutput ? "切换终端视图" : "切换阅读视图",
                detail: wrapOutput
                  ? "保留电脑终端的列宽，左右滑动查看"
                  : "适应屏宽，分层展示代码、工具输出和文件变更",
                onPress: () => setWrapOutput(!wrapOutput),
              },
              {
                label: "专注阅读",
                detail: "收起工具和输入区，让内容占据屏幕",
                onPress: () => {
                  Keyboard.dismiss();
                  setFocused(true);
                },
              },
              {
                label: copied ? "已复制输出" : "复制输出",
                onPress: () =>
                  void Clipboard.setStringAsync(
                    state.history ?? state.context + state.output,
                  ).then(() => setCopied(true)),
              },
              {
                label: pinned.has(selected.terminal_id)
                  ? "取消置顶"
                  : "置顶会话",
                disabled: !prefs.ready,
                onPress: () => togglePin(selected),
              },
              { label: "会话配色", onPress: () => setPaletteOpen(true) },
              {
                label: "上一个会话",
                disabled: selectedIndex <= 0,
                onPress: () => {
                  const a = orderedAgents[selectedIndex - 1];
                  if (a) openAgent(a);
                },
              },
              {
                label: "下一个会话",
                disabled: selectedIndex >= orderedAgents.length - 1,
                onPress: () => {
                  const a = orderedAgents[selectedIndex + 1];
                  if (a) openAgent(a);
                },
              },
              { label: "App 设置", onPress: () => setSettings(true) },
            ]}
          />
        ) : null}
        <SessionSwitcher
          visible={switcher && Boolean(selected) && !settings}
          agents={state.snapshot?.agents ?? []}
          pinned={pinned}
          disabled={state.busy || !prefs.ready}
          onClose={() => setSwitcher(false)}
          onSelect={openAgent}
          onPin={togglePin}
          appearanceOf={appearanceOf}
        />
        {paletteOpen && selected && preferenceKey && !settings ? (
          <SessionAppearanceSheet
            key={preferenceKey}
            title={titleOf(selected)}
            appearance={prefs.appearances[preferenceKey]}
            onChange={(value) =>
              preferences.setAppearance(preferenceKey, value)
            }
            onClose={() => setPaletteOpen(false)}
          />
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export default function App() {
  const [preferences] = useState(
    () =>
      new WorkspacePreferences({
        read: (key) => AsyncStorage.getItem(key),
        write: (key, value) => AsyncStorage.setItem(key, value),
      }),
  );
  const prefs = useSyncExternalStore(
    preferences.subscribe,
    preferences.getSnapshot,
  );
  // Load local appearance before subscribing native surfaces to its changes.
  useEffect(() => {
    void preferences.load();
  }, [preferences]);
  return (
    <SafeAreaProvider>
      <AppThemeProvider mode={prefs.theme}>
        <Client preferences={preferences} />
      </AppThemeProvider>
    </SafeAreaProvider>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    readingNotice: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 4,
    },
    fill: { flex: 1 },
    safe: { flex: 1, backgroundColor: colors.screen },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    brand: {
      fontSize: 22,
      fontWeight: "700",
      color: colors.ink,
      letterSpacing: -0.5,
    },
    connectionLine: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 20,
      paddingBottom: 8,
    },
    connectionDetails: {
      flex: 1,
      minWidth: 0,
      minHeight: 44,
      justifyContent: "center",
      gap: 2,
    },
    connectionName: {
      fontSize: 13,
      lineHeight: 19,
      fontWeight: "500",
      color: colors.secondary,
    },
    dot: { width: 6, height: 6, borderRadius: 3 },
    refresh: {
      marginLeft: "auto",
      padding: 12,
      minHeight: 44,
      justifyContent: "center",
    },
    heading: {
      fontSize: 28,
      fontWeight: "600",
      color: colors.ink,
      letterSpacing: -0.7,
    },
    secondary: { color: colors.secondary, fontSize: 14, lineHeight: 21 },
    meta: { color: colors.muted, fontSize: 12, lineHeight: 18 },
    error: {
      color: colors.blocked,
      backgroundColor: colors.panel,
      padding: 16,
      fontSize: 14,
      lineHeight: 20,
    },
    form: { padding: 20, gap: 24 },
    input: {
      minHeight: 48,
      backgroundColor: colors.input,
      borderRadius: 8,
      padding: 12,
      fontSize: 16,
      color: colors.ink,
    },
    button: {
      minHeight: 44,
      minWidth: 44,
      paddingHorizontal: 12,
      paddingVertical: 12,
      backgroundColor: colors.panel,
      borderRadius: 8,
      alignItems: "center",
      justifyContent: "center",
    },
    buttonText: { fontSize: 14, fontWeight: "500", color: colors.secondary },
    primaryButton: { backgroundColor: colors.accent },
    primaryText: { color: colors.screen, fontWeight: "600" },
    disabled: { opacity: 0.35 },
    pressed: { opacity: 0.65 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    boardHeading: { paddingHorizontal: 20, paddingTop: 8, gap: 4 },
    bottomNav: {
      flexDirection: "row",
      gap: 12,
      paddingHorizontal: 20,
      paddingVertical: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
    },
    navItem: { flex: 1 },
    switchTitle: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      minHeight: 44,
    },
    searchArea: { paddingHorizontal: 20, gap: 12 },
    filters: { gap: 8, paddingBottom: 4 },
    results: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      paddingHorizontal: 20,
      minHeight: 44,
    },
    clearFilters: { minHeight: 44, justifyContent: "center", paddingLeft: 8 },
    clearLabel: { color: colors.accent, fontSize: 12, fontWeight: "600" },
    list: { paddingHorizontal: 20, paddingBottom: 24 },
    boardList: { paddingBottom: 24 },
    boardItem: { paddingHorizontal: 20 },
    sectionHeader: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: 12,
    },
    sectionTitle: { fontSize: 14, fontWeight: "600", color: colors.secondary },
    card: {
      gap: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
      paddingVertical: 16,
    },
    cardTitle: {
      fontSize: 17,
      lineHeight: 24,
      fontWeight: "600",
      color: colors.ink,
      flex: 1,
    },
    chevron: { fontSize: 22, color: colors.muted },
    status: { fontSize: 12, fontWeight: "500" },
    empty: {
      paddingVertical: 40,
      fontSize: 14,
      lineHeight: 24,
      color: colors.secondary,
    },
    emptyState: {
      paddingHorizontal: 20,
      paddingVertical: 28,
      gap: 12,
      alignItems: "flex-start",
    },
    emptyTitle: {
      color: colors.ink,
      fontSize: 19,
      lineHeight: 26,
      fontWeight: "600",
    },
    dockInset: {
      position: "absolute",
      bottom: 0,
      left: 0,
      right: 0,
      backgroundColor: colors.sessionDock,
    },
    composer: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.sessionLine,
      backgroundColor: colors.sessionDock,
      paddingHorizontal: 8,
      paddingVertical: 6,
      gap: 6,
    },
    inlineInteraction: {
      marginHorizontal: 8,
      flexGrow: 0,
      maxHeight: "68%",
      borderRadius: 14,
      backgroundColor: colors.sessionDock,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.sessionLine,
    },
    interactionContent: {
      padding: 8,
      gap: 8,
    },
    focusNotice: {
      minHeight: 44,
      justifyContent: "center",
      paddingHorizontal: 12,
      backgroundColor: colors.attention,
    },
    attentionLabel: { fontSize: 12, color: colors.blocked, fontWeight: "500" },
    pending: { gap: 8 },
  }),
);
