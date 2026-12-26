import { Pressable, StyleSheet, Text, View } from "react-native";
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
export function SessionHeader({
  agent,
  online,
  busy,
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
              backendName(agent),
              machineOf(agent),
            ]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
      </Pressable>
      <View style={[styles.statusGroup, { backgroundColor: status + "16" }]}>
        <View style={[styles.statusLight, { backgroundColor: status }]} />
        <Text style={[styles.status, { color: status }]}>
          {online ? statusLabels[agent.agent_status] : "离线"}
        </Text>
      </View>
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
