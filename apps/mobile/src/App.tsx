import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Alert,
  AppState,
  BackHandler,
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
import { BoardIcon } from "./ui/BoardIcon.tsx";
import { AgentCard } from "./ui/AgentCard.tsx";
import { AttentionBar } from "./ui/AttentionBar.tsx";
import {
  type SessionGroup,
  navigationKey,
  rememberVisit,
  recentSessions,
  sessionGroups,
} from "./ui/sessionNavigation.ts";
import { SessionSwitcher } from "./ui/SessionSwitcher.tsx";
import {
  boardSections,
  sessionCapabilities,
  machineOf,
  machinesOf,
  sameNameTerminals,
  titleOf,
} from "./herdr/presentation.ts";
import { legacyInputPreview } from "./ui/codexApproval.ts";
import { quickApproval } from "./ui/approval.ts";
import { TerminalInputReview } from "./ui/TerminalInputReview.tsx";
import { ApprovalReview } from "./ui/ApprovalReview.tsx";
import { AnswerDock } from "./ui/AnswerDock.tsx";
import { TerminalControls } from "./ui/TerminalControls.tsx";
import { SessionHeader, SessionPlaceholder } from "./ui/SessionHeader.tsx";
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
import { BackSwipeArea } from "./ui/BackSwipeArea.tsx";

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
  const [switcher, setSwitcher] = useState<"all" | "blocked" | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [machine, setMachine] = useState("全部");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [tab, setTab] = useState<"agents" | "machines">("agents");
  const [byMachine, setByMachine] = useState(false);
  const board = useRef<SectionList<HerdrAgent, SessionGroup>>(null);
  useEffect(() => {
    board.current?.getScrollResponder()?.scrollTo({ y: 0, animated: false });
  }, [machine, statusFilter, query, byMachine]);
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
  const duplicates = useMemo(
    () => sameNameTerminals(state.snapshot?.agents ?? []),
    [state.snapshot],
  );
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
  const toggleGroup = (name: string) => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (!next.delete(name)) next.add(name);
      return next;
    });
  };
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
  const blocked = useMemo(
    () => orderedAgents.filter((agent) => agent.agent_status === "blocked"),
    [orderedAgents],
  );
  const selectedIndex = orderedAgents.findIndex(
    (agent) => agent.terminal_id === selectedID,
  );
  const visitScope = JSON.stringify([profileId, state.snapshot?.gateway_id]);
  const currentKey = state.selected && navigationKey(state.selected);
  const [visits, setVisits] = useState<{ scope: string; keys: string[] }>({
    scope: visitScope,
    keys: [],
  });
  useEffect(() => {
    setVisits((old) => {
      const keys = old.scope === visitScope ? old.keys : [];
      if (old.scope === visitScope && (!currentKey || keys[0] === currentKey))
        return old;
      return {
        scope: visitScope,
        keys: currentKey ? rememberVisit(keys, currentKey) : keys,
      };
    });
  }, [visitScope, currentKey]);
  const recent = visits.scope === visitScope ? visits.keys : [];
  const previousAgent = useMemo(
    () =>
      recentSessions(orderedAgents, recent).find(
        (a) => a.terminal_id !== selectedID,
      ),
    [orderedAgents, recent, selectedID],
  );
  const openAgent = (agent: HerdrAgent) => {
    const latest = controller.getSnapshot();
    if (
      latest.busy ||
      latest.profileId !== profileId ||
      latest.snapshot?.gateway_id !== state.snapshot?.gateway_id
    )
      return;
    const target = latest.snapshot?.agents.find(
      (a) => navigationKey(a) === navigationKey(agent),
    );
    if (!target) return;
    controller.prepare(target);
    Keyboard.dismiss();
    setCopied(false);
    controller.select(target);
    setSwitcher(null);
    setPaletteOpen(false);
    setSessionMenu(false);
  };
  const openBlocked = (agent: HerdrAgent) => {
    const latest = controller.getSnapshot();
    if (
      latest.busy ||
      latest.phase !== "ready" ||
      latest.selected?.terminal_id !== selectedID ||
      latest.snapshot?.gateway_id !== state.snapshot?.gateway_id
    )
      return;
    const target = latest.snapshot?.agents.find(
      (item) =>
        item.terminal_id === agent.terminal_id &&
        item.pane_id === agent.pane_id &&
        item.agent_status === "blocked",
    );
    if (target) openAgent(target);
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

  // Roster events and the selected screen stream have independent lifetimes.
  // Older gateways continue to use the short polling interval.
  useEffect(() => {
    if (!profileId || settings) return;
    let disposed = false;
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let eventRequest: AbortController | undefined;
    let eventConnected = false;
    let failures = 0;
    let generation = 0;
    const pause = () => {
      ++generation;
      request?.abort();
      controller.suspendScreens();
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
              await controller.syncAfterChange(
                watchRequest.signal,
                controller.following ? 900 : 200,
              );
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
      const poll = new AbortController();
      request = poll;
      await controller.sync(poll.signal);
      if (
        !disposed &&
        !poll.signal.aborted &&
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
        const screen = controller.getSnapshot();
        failures = screen.phase === "offline" ? failures + 1 : 0;
        // A stream still waiting for its first frame may already be falling
        // back to polling. Don't schedule a 15 s gap after the initial read.
        const streaming =
          controller.following &&
          (screen.inputReady || screen.history !== null);
        timer = setTimeout(
          () => void tick(current),
          failures
            ? ([1000, 3000, 6000][failures - 1] ?? 10_000)
            : screen.selected
              ? streaming
                ? 15000
                : 2_000
              : eventConnected &&
                  !screen.snapshot?.capabilities?.includes("rex-v1")
                ? 30_000
                : 5_000,
        );
      }
    };
    const wake = () => {
      failures = 0;
      pause();
      void tick(generation);
    };
    // The network monitor and the long poll belong to the connection. A
    // window switch only replaces the screen request, immediately on select.
    let terminal = controller.getSnapshot().selected?.terminal_id;
    const unsubscribe = controller.subscribe(() => {
      const next = controller.getSnapshot().selected?.terminal_id;
      if (next === terminal) return;
      terminal = next;
      failures = 0;
      request?.abort();
      clearTimeout(timer);
      void tick(generation);
    });
    const appState = AppState.addEventListener("change", (value) => {
      value === "active" ? wake() : pause();
    });
    const network = Network.addNetworkStateListener(wake);
    wake();
    return () => {
      disposed = true;
      unsubscribe();
      pause();
      appState.remove();
      network.remove();
    };
  }, [profileId, controller, settings]);

  const refresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    void controller
      .refresh(new AbortController().signal)
      .finally(() => setRefreshing(false));
  };
  const selected = state.selected;
  const canGoBack = Boolean(
    profileId && (selected || settings || tab === "machines"),
  );
  const goBack = useCallback(() => {
    if (!canGoBack || controller.getSnapshot().busy) return;
    Keyboard.dismiss();
    if (settings) {
      setSettings(false);
      return;
    }
    if (tab === "machines") {
      setTab("agents");
      return;
    }
    controller.select(null);
    setFocused(false);
    setCopied(false);
  }, [canGoBack, controller, settings, tab]);
  useEffect(() => {
    if (Platform.OS !== "android" || !canGoBack) return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        goBack();
        return true;
      },
    );
    return () => subscription.remove();
  }, [canGoBack, goBack]);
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
  const [dialogView, setDialogView] = useState<{
    id: string;
    mode: "original" | "keys" | "details";
  } | null>(null);
  const [answered, setAnswered] = useState<{
    id: string;
    label: string;
  } | null>(null);
  const touchDialog =
    state.dialog && capabilities.includes("touch-dialog-v1")
      ? state.dialog
      : null;
  const promptView =
    touchDialog && dialogView?.id === touchDialog.id ? dialogView.mode : null;
  const showDialogKeyboard = promptView === "keys";
  const lastApprovalTap = useRef(-Infinity);
  const toggleView = () => {
    setDialogView(null);
    setWrapOutput(!wrapOutput);
  };
  const chooseAnswer = async (optionID: string, confirmedRule?: string) => {
    const dialog = touchDialog;
    if (!controlsReady || !dialog || answered?.id === dialog.id) return;
    // A native confirmation may stay open across a refresh or a session change.
    const current = controller.getSnapshot();
    if (
      current.dialog !== dialog ||
      current.profileId !== profileId ||
      current.selected?.terminal_id !== selectedID ||
      current.snapshot?.gateway_id !== state.snapshot?.gateway_id
    )
      return;
    // A fast Hub may replace the whole prompt between two taps in the
    // same place. Do not let the second tap authorize the next request.
    if (dialog.family === "permission" && confirmedRule === undefined) {
      const now = performance.now();
      if (now - lastApprovalTap.current < 400) return;
      lastApprovalTap.current = now;
    }
    Keyboard.dismiss();
    setOperationError(null);
    const signal = new AbortController().signal;
    const sent =
      confirmedRule === undefined
        ? await controller.answer(dialog.id, optionID, signal)
        : await controller.confirmRule(
            dialog.id,
            optionID,
            confirmedRule,
            signal,
          );
    if (sent)
      setAnswered({
        id: dialog.id,
        label:
          confirmedRule ??
          dialog.options.find((o) => o.id === optionID)?.label ??
          "",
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
  const approval = useMemo(
    () => quickApproval(selected?.agent, touchDialog, state.output),
    [selected?.agent, touchDialog, state.output],
  );
  const [manualInput, setManualInput] = useState(false);
  useEffect(() => setManualInput(false), [preferenceKey, state.output]);
  const readingPrompt =
    !state.preview &&
    !isHistory &&
    !focused &&
    wrapOutput &&
    (!promptView || promptView === "details") &&
    !menuOpen;
  const review = readingPrompt ? approval?.review : null;
  const compactReview = !!review && promptView !== "details";
  const inputPreview = useMemo(() => {
    if (!readingPrompt || touchDialog || selected?.agent_status !== "blocked")
      return null;
    return legacyInputPreview(selected.agent, state.output);
  }, [
    selected?.agent_status,
    selected?.agent,
    readingPrompt,
    touchDialog,
    state.output,
  ]);
  const legacyInput = manualInput ? null : inputPreview;
  const inputKeys = !!inputPreview && manualInput;
  // Replace only the verified prompt. Keep the preceding exchange, history,
  // raw view and copy operation on the original terminal data.
  const screen = review ? review.before : state.preview || state.output;
  const waitingForScreen =
    !isHistory &&
    !screen &&
    !review &&
    !state.context &&
    !state.inputReady &&
    !state.busy &&
    !state.pending;
  const permissionID =
    touchDialog?.family === "permission" ? touchDialog.id : undefined;
  const supportsHistory = capabilities.includes("terminal-history-v1");
  const prefetch = Boolean(
    selectedID &&
    supportsHistory &&
    state.output &&
    !state.context &&
    !isHistory &&
    !state.busy &&
    state.phase === "ready",
  );
  useEffect(() => {
    if (!prefetch) return;
    const request = new AbortController();
    const timer = setTimeout(
      () => void controller.prefetchHistory(request.signal),
      permissionID ? 0 : 400,
    );
    return () => {
      clearTimeout(timer);
      request.abort();
    };
  }, [controller, selectedID, prefetch, permissionID]);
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
    // A finger can land on a number just as a different prompt appears.
    const current = controller.getSnapshot();
    if (
      current.selected?.terminal_id !== selectedID ||
      current.profileId !== profileId ||
      current.snapshot?.gateway_id !== state.snapshot?.gateway_id ||
      current.dialog !== state.dialog ||
      (inputKeys && current.output !== state.output) ||
      current.menu !== state.menu
    )
      return false;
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
    <BackSwipeArea
      onBack={canGoBack && !state.busy ? goBack : undefined}
      style={[
        styles.safe,
        selected && !settings && { backgroundColor: colors.sessionBar },
      ]}
      edges={["top", "bottom", "left", "right"]}
    >
      {selected && !settings && !focused ? (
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
            syncing={
              state.phase === "ready" &&
              !isHistory &&
              !state.inputReady &&
              !state.busy &&
              !state.pending
            }
            retrying={refreshing}
            onRetry={refresh}
            focused={focused}
            reading={wrapOutput}
            onToggleView={toggleView}
            onBack={goBack}
            onSwitch={() => setSwitcher("all")}
            onMore={() => {
              Keyboard.dismiss();
              if (focused) setFocused(false);
              else setSessionMenu(true);
            }}
          />
        ) : (
          <View style={styles.header}>
            {settings || !profileId ? (
              <>
                <Text style={styles.brand}>
                  {settings ? "设置" : "AgentPocket"}
                </Text>
                {profileId ? (
                  <Button label="返回" onPress={goBack} disabled={state.busy} />
                ) : (
                  <Text style={styles.connectionName}>
                    {state.phase === "loading"
                      ? "正在读取连接…"
                      : "连接你的电脑"}
                  </Text>
                )}
              </>
            ) : (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="查看连接配置"
                  disabled={state.busy}
                  onPress={() => {
                    Keyboard.dismiss();
                    setSettings(true);
                  }}
                  style={styles.connectionDetails}
                >
                  <Text style={styles.brand}>
                    {tab === "machines" ? "机器" : "AgentPocket"}
                  </Text>
                  <View style={styles.connectionLine}>
                    <View
                      style={[
                        styles.dot,
                        {
                          backgroundColor:
                            state.phase === "ready"
                              ? colors.done
                              : colors.blocked,
                        },
                      ]}
                    />
                    <Text style={styles.connectionName} numberOfLines={1}>
                      {activeProfile?.name} ·{" "}
                      {state.phase === "ready"
                        ? "已连接"
                        : state.snapshot
                          ? "离线，显示上次同步"
                          : "离线"}
                    </Text>
                  </View>
                </Pressable>
                {tab === "agents" && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      byMachine ? "切换为按状态分组" : "切换为按机器分组"
                    }
                    onPress={() => setByMachine(!byMachine)}
                    style={({ pressed }) => [
                      styles.groupMode,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.groupLabel}>
                      {byMachine ? "按状态" : "按机器"}
                    </Text>
                  </Pressable>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={refreshing ? "刷新中" : "刷新"}
                  disabled={state.busy || refreshing}
                  onPress={refresh}
                  style={({ pressed }) => [
                    styles.action,
                    (pressed || refreshing) && styles.pressed,
                  ]}
                >
                  <BoardIcon
                    name="refresh"
                    color={colors.secondary}
                    size={21}
                  />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="设置"
                  disabled={state.busy}
                  onPress={() => {
                    Keyboard.dismiss();
                    setSettings(true);
                  }}
                  style={({ pressed }) => [
                    styles.action,
                    pressed && styles.pressed,
                  ]}
                >
                  <BoardIcon name="settings" color={colors.ink} size={23} />
                </Pressable>
              </>
            )}
          </View>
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
                setCollapsed(new Set());
                setTab("agents");
                setSwitcher(null);
                setAnswered(null);
                setDialogView(null);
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
            {!!state.preview && (
              <Text accessibilityLiveRegion="polite" style={styles.preview}>
                {state.phase === "offline"
                  ? "离线 · 上次画面仅供查看"
                  : "只读预览 · 正在同步最新内容"}
              </Text>
            )}
            {legacyInput ? (
              <TerminalInputReview
                key={preferenceKey}
                input={legacyInput}
                original={state.output}
                context={state.context}
                fontSize={fontSize}
                onManual={() => setManualInput(true)}
              />
            ) : waitingForScreen ? (
              <SessionPlaceholder
                agent={selected}
                error={state.phase === "offline" ? state.error : null}
                retrying={refreshing}
                onRetry={refresh}
              />
            ) : (
              <TerminalOutput
                key={preferenceKey}
                text={state.history ?? state.context + screen}
                emptyLabel={state.inputReady ? "终端暂无输出" : "正在同步窗口…"}
                liveRuns={
                  !isHistory && !state.context && screen === state.output
                    ? liveRuns
                    : undefined
                }
                fontSize={fontSize}
                onFont={setFontSize}
                imageLoader={
                  supportsImages && !state.preview ? loadPreview : undefined
                }
                onImage={
                  supportsImages && !state.preview ? openImage : undefined
                }
                wrap={wrapOutput}
                permissionID={permissionID}
                promptRows={
                  manualPrompt || compactReview
                    ? undefined
                    : approval?.promptRows
                }
                compactReview={compactReview}
                review={
                  review && touchDialog && !compactReview ? (
                    <ApprovalReview
                      key={touchDialog.id}
                      review={review}
                      fontSize={fontSize}
                      onOriginal={() => {
                        Keyboard.dismiss();
                        setDialogView({ id: touchDialog.id, mode: "original" });
                      }}
                    />
                  ) : undefined
                }
                conversation={
                  !!selected.agent &&
                  ["codex", "claude", "claude-code"].includes(selected.agent) &&
                  !menuOpen &&
                  (!touchDialog || !!review)
                }
                history={{
                  reading: isHistory,
                  resumeLabel: permissionID
                    ? "回到授权"
                    : touchDialog || touchMenu
                      ? "回到待处理"
                      : undefined,
                  changed: state.historyChanged,
                  loading: state.loadingHistory,
                  error: state.historyError,
                  canLoad: Boolean(
                    nextPage && !state.preview && !state.historyExhausted,
                  ),
                  canHold: Boolean(
                    state.output && !state.busy && !state.pending,
                  ),
                  onHold: holdOutput,
                  onMore: loadHistory,
                  onResume: () => {
                    Keyboard.dismiss();
                    setManualMenu(false);
                    setDialogView(null);
                    if (approval?.review) setWrapOutput(true);
                    returnLive();
                  },
                }}
                appearance={
                  preferenceKey ? prefs.appearances[preferenceKey] : undefined
                }
              />
            )}
            {inlinePrompt ? (
              <ScrollView
                key={touchMenu?.id ?? touchDialog?.id}
                style={
                  approval?.review
                    ? styles.reviewActions
                    : styles.inlineInteraction
                }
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
                    reviewing={!!review}
                    details={promptView === "details"}
                    onDetails={(expand) =>
                      setDialogView(
                        expand ? { id: touchDialog.id, mode: "details" } : null,
                      )
                    }
                    dialog={touchDialog}
                    approval={approval}
                    disabled={!controlsReady || answered?.id === touchDialog.id}
                    busy={state.busy}
                    sent={
                      answered?.id === touchDialog.id ? answered.label : null
                    }
                    onChoose={(option) => void chooseAnswer(option)}
                    onConfirmRule={(id, label) => void chooseAnswer(id, label)}
                    showKeyboard={showDialogKeyboard}
                    onReview={() => {
                      Keyboard.dismiss();
                      setDialogView(null);
                      setWrapOutput(true);
                    }}
                    onKeyboard={() => {
                      Keyboard.dismiss();
                      setDialogView(
                        showDialogKeyboard
                          ? null
                          : { id: touchDialog.id, mode: "keys" },
                      );
                    }}
                  />
                ) : null}
              </ScrollView>
            ) : null}
            {!focused &&
            ((!legacyInput && (!inlinePrompt || manualPrompt)) ||
              state.pending ||
              state.error) ? (
              <View style={styles.composer}>
                {inputKeys && (
                  <Pressable
                    accessibilityRole="button"
                    style={styles.focusNotice}
                    onPress={() => setManualInput(false)}
                  >
                    <Text style={styles.attentionLabel}>返回预览</Text>
                  </Pressable>
                )}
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
                {state.error &&
                  !state.pending &&
                  !(waitingForScreen && state.phase === "offline") && (
                    <View style={styles.readingNotice}>
                      <Text
                        accessibilityLiveRegion="polite"
                        style={[styles.secondary, { flex: 1 }]}
                      >
                        {state.error}
                      </Text>
                      <Button
                        label={
                          refreshing
                            ? "连接中"
                            : state.phase === "offline"
                              ? "重连"
                              : "刷新"
                        }
                        disabled={state.busy || refreshing}
                        onPress={refresh}
                      />
                    </View>
                  )}
                {!legacyInput && (!inlinePrompt || manualPrompt) && (
                  <TerminalControls
                    key={preferenceKey}
                    agent={selected}
                    draft={draft}
                    ready={prefs.ready && controlsReady}
                    editing={prefs.ready}
                    history={isHistory}
                    optionCount={
                      showDialogKeyboard && approval
                        ? approval.rules.length + 2
                        : inputKeys
                          ? 2
                          : undefined
                    }
                    manualDialog={
                      !isHistory &&
                      (showDialogKeyboard ||
                        inputKeys ||
                        (menuOpen && (!touchMenu || manualMenu)))
                    }
                    menuOpen={menuOpen}
                    status={sessionStatus}
                    switchSession={
                      orderedAgents.length > 1
                        ? {
                            disabled:
                              state.phase !== "ready" ||
                              state.busy ||
                              !prefs.ready,
                            open: () => {
                              Keyboard.dismiss();
                              setSwitcher("all");
                            },
                            previous: previousAgent
                              ? {
                                  title: titleOf(previousAgent),
                                  open: () => {
                                    Keyboard.dismiss();
                                    openAgent(previousAgent);
                                  },
                                }
                              : undefined,
                          }
                        : undefined
                    }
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
            {!focused && (
              <AttentionBar
                key={state.snapshot?.gateway_id}
                current={selected.terminal_id}
                blocked={blocked}
                disabled={state.phase !== "ready" || state.busy || !prefs.ready}
                onPrepare={(agent) => controller.prepare(agent)}
                onSelect={openBlocked}
                onList={() => {
                  Keyboard.dismiss();
                  setSwitcher("blocked");
                }}
              />
            )}
          </>
        ) : (
          <>
            {state.phase === "ready" &&
            state.snapshot?.offline_backends?.length ? (
              <Text style={[styles.secondary, { paddingHorizontal: 20 }]}>
                {state.snapshot.offline_backends.join("、")}{" "}
                暂时离线，恢复后会自动显示会话。
              </Text>
            ) : null}
            {tab === "machines" ? (
              <FlatList
                data={machines}
                ListHeaderComponent={
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setMachine("全部");
                      setTab("agents");
                    }}
                    style={styles.card}
                  >
                    <Text style={styles.cardTitle}>全部机器</Text>
                  </Pressable>
                }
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
              <>
                <StatusBoard
                  counts={counts}
                  value={statusFilter}
                  onChange={setStatusFilter}
                />
                {hasFilters && (
                  <View style={styles.results}>
                    <Text
                      accessibilityLiveRegion="polite"
                      numberOfLines={1}
                      style={[styles.meta, { flex: 1 }]}
                    >
                      {machine === "全部" ? "筛选结果" : machine} ·{" "}
                      {visibleCount} 个会话
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="清除搜索、机器和状态筛选"
                      onPress={clearFilters}
                      style={styles.clearFilters}
                    >
                      <Text style={styles.clearLabel}>清除筛选</Text>
                    </Pressable>
                  </View>
                )}
                <SectionList
                  ref={board}
                  sections={sessionGroups(
                    sections,
                    pinned,
                    hasFilters ? new Set() : collapsed,
                    byMachine,
                  )}
                  keyExtractor={(item) => item.terminal_id}
                  contentContainerStyle={styles.boardList}
                  stickySectionHeadersEnabled={!byMachine}
                  keyboardShouldPersistTaps="handled"
                  keyboardDismissMode="on-drag"
                  refreshing={refreshing}
                  onRefresh={refresh}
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
                  renderSectionHeader={({ section }) => {
                    const folded = section.data.length === 0;
                    const group = section.group;
                    const label = group
                      ? group === "pinned"
                        ? "置顶"
                        : statusTitles[group]
                      : section.machine;
                    const tint =
                      group && group !== "pinned"
                        ? colors[group]
                        : colors.secondary;
                    return (
                      <Pressable
                        accessible
                        accessibilityRole={hasFilters ? "header" : "button"}
                        accessibilityLabel={`${label}，${section.count} 个会话，${section.pending} 个待处理`}
                        accessibilityState={
                          hasFilters ? {} : { expanded: !folded }
                        }
                        disabled={hasFilters}
                        onPress={() => toggleGroup(section.key)}
                        style={({ pressed }) => [
                          styles.sectionHeader,
                          pressed && styles.pressed,
                        ]}
                      >
                        {group && group !== "pinned" ? (
                          <View
                            style={[styles.groupDot, { backgroundColor: tint }]}
                          />
                        ) : (
                          <BoardIcon
                            name={group ? "pinned" : "machine"}
                            color={colors.muted}
                            size={17}
                          />
                        )}
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.sectionTitle,
                            group === "blocked" && { color: tint },
                          ]}
                        >
                          {label}
                        </Text>
                        <Text style={styles.meta}>{section.count}</Text>
                        <View style={styles.fill} />
                        {!group && folded && section.pending > 0 && (
                          <Text
                            style={[styles.status, { color: colors.blocked }]}
                          >
                            {section.pending} 待处理
                          </Text>
                        )}
                        {!hasFilters && (
                          <View style={folded && styles.folded}>
                            <BoardIcon
                              name="chevron"
                              color={colors.muted}
                              size={17}
                            />
                          </View>
                        )}
                      </Pressable>
                    );
                  }}
                  renderItem={({ item, index, section }) => (
                    <AgentCard
                      showMachine={!!section.group}
                      groupedStatus={
                        !!section.group && section.group !== "pinned"
                      }
                      showAddress={duplicates.has(item.terminal_id)}
                      first={index === 0}
                      last={index === section.data.length - 1}
                      agent={item}
                      appearance={appearanceOf(item)}
                      pinned={pinned.has(item.terminal_id)}
                      disabled={state.busy || !prefs.ready}
                      onPin={() => togglePin(item)}
                      onPrepare={() => controller.prepare(item)}
                      onOpen={() => openAgent(item)}
                    />
                  )}
                />
              </>
            )}
            {tab === "agents" ? (
              <View style={styles.bottomNav}>
                <View style={styles.searchArea}>
                  <BoardIcon name="search" color={colors.muted} />
                  <TextInput
                    accessibilityLabel="搜索会话"
                    value={query}
                    onChangeText={setQuery}
                    placeholder={
                      blocked.length ? "搜索会话" : "搜索会话、Agent 或机器"
                    }
                    placeholderTextColor={colors.muted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardAppearance={scheme}
                    returnKeyType="search"
                    onSubmitEditing={Keyboard.dismiss}
                    style={styles.input}
                  />
                  {query.length > 0 && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="清空搜索"
                      style={styles.action}
                      onPress={() => setQuery("")}
                    >
                      <BoardIcon
                        name="clear"
                        size={17}
                        color={colors.secondary}
                      />
                    </Pressable>
                  )}
                </View>
                {!blocked.length && previousAgent && !hasFilters && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`继续上次会话 ${titleOf(previousAgent)}，${machineOf(previousAgent)}`}
                    disabled={state.busy || !prefs.ready}
                    onPressIn={() => controller.prepare(previousAgent)}
                    onPress={() => openAgent(previousAgent)}
                    style={({ pressed }) => [
                      styles.machineButton,
                      styles.resume,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text numberOfLines={1} style={styles.groupLabel}>
                      继续 · {titleOf(previousAgent)}
                    </Text>
                  </Pressable>
                )}
                {!!blocked.length && !query && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`处理全部机器的 ${blocked.length} 个待处理会话，从 ${titleOf(blocked[0]!)} 开始`}
                    disabled={
                      state.busy || !prefs.ready || state.phase !== "ready"
                    }
                    onPressIn={() => controller.prepare(blocked[0]!)}
                    onPress={() => openBlocked(blocked[0]!)}
                    style={({ pressed }) => [
                      styles.machineButton,
                      styles.startQueue,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.startLabel}>
                      去处理 {blocked.length} ›
                    </Text>
                  </Pressable>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`机器，${machines.length} 台`}
                  onPress={() => {
                    Keyboard.dismiss();
                    setTab("machines");
                  }}
                  style={({ pressed }) => [
                    styles.machineButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <BoardIcon name="machine" size={21} color={colors.ink} />
                  <Text style={styles.machineCount}>{machines.length}</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.bottomNav}>
                <View style={styles.fill}>
                  <Button label="返回工作台" onPress={() => setTab("agents")} />
                </View>
              </View>
            )}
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
                onPress: toggleView,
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
        {switcher && selected && !settings && (
          <SessionSwitcher
            current={selected}
            recent={recent}
            duplicates={duplicates}
            initialFilter={switcher}
            agents={state.snapshot?.agents ?? []}
            pinned={pinned}
            online={state.phase === "ready"}
            disabled={state.busy || !prefs.ready}
            onClose={() => setSwitcher(null)}
            onPrepare={(agent) => controller.prepare(agent)}
            onSelect={(agent, onlyBlocked) =>
              onlyBlocked ? openBlocked(agent) : openAgent(agent)
            }
            onPin={togglePin}
            appearanceOf={appearanceOf}
          />
        )}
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
    </BackSwipeArea>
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
    groupMode: {
      alignItems: "center",
      justifyContent: "center",
      minHeight: 44,
      paddingHorizontal: 6,
    },
    groupLabel: { color: colors.accent, fontSize: 14, fontWeight: "600" },
    resume: { maxWidth: "37%" },
    groupDot: { width: 8, height: 8, borderRadius: 4, marginRight: 2 },
    brand: {
      fontSize: 22,
      fontWeight: "700",
      color: colors.ink,
      letterSpacing: -0.5,
    },
    connectionLine: { flexDirection: "row", alignItems: "center", gap: 6 },
    connectionDetails: {
      flex: 1,
      minWidth: 0,
      minHeight: 44,
      justifyContent: "center",
      gap: 3,
    },
    connectionName: {
      flexShrink: 1,
      fontSize: 12,
      lineHeight: 17,
      color: colors.secondary,
    },
    dot: { width: 6, height: 6, borderRadius: 3 },
    action: {
      width: 44,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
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
      flex: 1,
      minWidth: 0,
      minHeight: 46,
      paddingVertical: 6,
      fontSize: 15,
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
    bottomNav: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      paddingHorizontal: 16,
      paddingVertical: 9,
    },
    machineButton: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingHorizontal: 14,
      minHeight: 46,
      borderRadius: 24,
      backgroundColor: colors.input,
    },
    startQueue: { backgroundColor: colors.attention },
    startLabel: { fontSize: 14, color: colors.blocked, fontWeight: "600" },
    machineCount: { fontSize: 15, fontWeight: "600", color: colors.ink },
    searchArea: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingLeft: 15,
      paddingRight: 4,
      backgroundColor: colors.input,
      borderRadius: 24,
    },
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
    boardList: { paddingHorizontal: 14, paddingBottom: 14 },
    sectionHeader: {
      backgroundColor: colors.screen,
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      paddingHorizontal: 8,
      minHeight: 46,
    },
    sectionTitle: {
      fontSize: 14,
      fontWeight: "600",
      color: colors.secondary,
      flexShrink: 1,
    },
    folded: { transform: [{ rotate: "-90deg" }] },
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
    preview: {
      fontSize: 12,
      textAlign: "center",
      color: colors.blocked,
      backgroundColor: colors.attention,
      paddingVertical: 6,
    },
    composer: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.sessionLine,
      backgroundColor: colors.sessionDock,
      paddingHorizontal: 10,
      paddingVertical: 8,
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
    reviewActions: {
      flexGrow: 0,
      maxHeight: "50%",
      paddingHorizontal: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.sessionLine,
      backgroundColor: colors.sessionDock,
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
