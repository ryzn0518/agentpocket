import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { HerdrAgent } from "../herdr/contracts.ts";
import {
  agentForApp,
  backendName,
  machineOf,
  titleOf,
} from "../herdr/presentation.ts";
import { BoardIcon } from "./BoardIcon.tsx";
import { statusLabels } from "./theme.ts";
import { themedStyles } from "./AppTheme.tsx";

function SyncStatus({
  onRetry,
  retrying,
}: {
  onRetry(): void;
  retrying: boolean;
}) {
  const { colors, styles } = useStyles();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 2000);
    return () => clearTimeout(timer);
  }, []);
  return slow && !retrying ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="重新读取当前窗口"
      style={styles.retry}
      onPress={onRetry}
    >
      <BoardIcon name="refresh" color={colors.sessionAccent} size={16} />
      <Text style={styles.read}>重试</Text>
    </Pressable>
  ) : (
    <View style={styles.statusGroup} accessibilityLabel="正在同步窗口">
      <ActivityIndicator color={colors.sessionMeta} size="small" />
      <Text style={[styles.status, { color: colors.sessionMeta }]}>同步中</Text>
    </View>
  );
}

export function SessionPlaceholder({
  agent,
  error,
  retrying,
  onRetry,
}: {
  agent: HerdrAgent;
  error: string | null;
  retrying: boolean;
  onRetry(): void;
}) {
  const { colors, styles } = useStyles();
  const title =
    agent.title && agent.title !== titleOf(agent) ? agent.title : null;
  return (
    <ScrollView
      contentContainerStyle={styles.placeholder}
      alwaysBounceVertical={false}
      keyboardShouldPersistTaps="handled"
    >
      <BoardIcon
        name={error ? "machine" : "terminal"}
        size={34}
        color={error ? colors.sessionMeta : colors.sessionAccent}
      />
      <Text style={styles.summary} numberOfLines={3}>
        {title || (error ? "窗口暂时不可用" : "正在读取窗口…")}
      </Text>
      {error || title ? (
        <Text accessibilityLiveRegion="polite" style={styles.detail}>
          {error || "正在读取窗口…"}
        </Text>
      ) : null}
      {error ? (
        <Pressable
          accessibilityRole="button"
          disabled={retrying}
          style={styles.retry}
          onPress={onRetry}
        >
          {retrying ? (
            <ActivityIndicator color={colors.sessionAccent} size="small" />
          ) : (
            <BoardIcon name="refresh" color={colors.sessionAccent} size={17} />
          )}
          <Text style={styles.read}>{retrying ? "连接中" : "重新连接"}</Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

export function SessionHeader({
  agent,
  online,
  busy,
  syncing,
  retrying,
  onRetry,
  focused,
  reading,
  onToggleView,
  onBack,
  onSwitch,
  onMore,
}: {
  agent: HerdrAgent;
  online: boolean;
  busy: boolean;
  syncing: boolean;
  retrying: boolean;
  onRetry(): void;
  focused: boolean;
  reading: boolean;
  onToggleView(): void;
  onBack(): void;
  onSwitch(): void;
  onMore(): void;
}) {
  const { colors, styles } = useStyles();
  const agentName = agent.agent ? agentForApp(agent.agent) : "Shell";
  const status = !online
    ? colors.sessionMeta
    : agent.agent_status === "blocked"
      ? colors.blocked
      : agent.agent_status === "working"
        ? colors.sessionAccent
        : colors.sessionReady;
  return (
    <View style={styles.header}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="返回会话列表"
        disabled={busy}
        onPress={onBack}
        style={styles.back}
      >
        <BoardIcon name="back" color={colors.sessionText} size={24} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`切换会话，当前为 ${machineOf(agent)} 的 ${titleOf(agent)}`}
        disabled={busy}
        onPress={onSwitch}
        style={styles.title}
      >
        <View style={styles.titleLine}>
          <Text numberOfLines={1} ellipsizeMode="middle" style={styles.name}>
            {titleOf(agent)}
          </Text>
          <BoardIcon name="chevron" color={colors.sessionMeta} size={15} />
        </View>
        <View style={styles.titleLine}>
          {agent.agent &&
            ["codex", "claude", "claude-code"].includes(agent.agent) && (
              <BoardIcon
                name={agent.agent === "codex" ? "codex" : "claude"}
                color={agent.agent === "codex" ? colors.sessionMeta : "#d97757"}
                size={14}
              />
            )}
          <Text numberOfLines={1} style={styles.meta}>
            {[
              agentName === "codex"
                ? "Codex"
                : agentName === "claude"
                  ? "Claude Code"
                  : agentName,
              machineOf(agent),
              agent.backend === "rex" ? backendName(agent) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
      </Pressable>
      {syncing ? (
        <SyncStatus
          key={agent.terminal_id}
          retrying={retrying}
          onRetry={onRetry}
        />
      ) : (
        <View style={[styles.statusGroup, { backgroundColor: status + "16" }]}>
          <View style={[styles.statusLight, { backgroundColor: status }]} />
          <Text style={[styles.status, { color: status }]}>
            {online ? statusLabels[agent.agent_status] : "离线"}
          </Text>
        </View>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={reading ? "切换终端视图" : "切换阅读视图"}
        onPress={onToggleView}
        style={styles.more}
      >
        {reading ? (
          <BoardIcon name="terminal" color={colors.sessionText} size={22} />
        ) : (
          <Text style={styles.read}>阅读</Text>
        )}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={focused ? "退出专注阅读" : "更多会话操作"}
        disabled={busy}
        onPress={onMore}
        style={styles.more}
      >
        {focused ? (
          <Text style={styles.read}>退出</Text>
        ) : (
          <BoardIcon name="dots" size={22} color={colors.sessionText} />
        )}
      </Pressable>
    </View>
  );
}
const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    placeholder: {
      flexGrow: 1,
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      paddingHorizontal: 32,
      paddingVertical: 20,
    },
    summary: {
      fontSize: 17,
      fontWeight: "600",
      color: colors.sessionText,
      textAlign: "center",
    },
    detail: {
      fontSize: 14,
      color: colors.sessionMeta,
      lineHeight: 21,
      textAlign: "center",
      maxWidth: 300,
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      paddingRight: 4,
      paddingVertical: 5,
      borderBottomWidth: StyleSheet.hairlineWidth,
      backgroundColor: colors.sessionBar,
      borderBottomColor: colors.sessionLine,
    },
    back: {
      minWidth: 44,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    titleLine: { flexDirection: "row", alignItems: "center", gap: 5 },
    title: { flex: 1, minHeight: 44, justifyContent: "center", gap: 3 },
    name: {
      flexShrink: 1,
      fontSize: 16,
      fontWeight: "600",
      color: colors.sessionText,
    },
    meta: { flexShrink: 1, fontSize: 12, color: colors.sessionMeta },
    statusGroup: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      borderRadius: 14,
      paddingHorizontal: 9,
      paddingVertical: 5,
    },
    statusLight: { width: 6, height: 6, borderRadius: 3 },
    retry: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      minHeight: 44,
      paddingHorizontal: 9,
    },
    status: { fontSize: 12, fontWeight: "500" },
    more: {
      minWidth: 44,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    read: { color: colors.sessionAccent, fontSize: 14, fontWeight: "600" },
  }),
);
