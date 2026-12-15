import { Pressable, StyleSheet, Text, View } from "react-native";
import type { HerdrAgent } from "../herdr/contracts.ts";
import {
  agentForApp,
  backendName,
  machineOf,
  titleOf,
} from "../herdr/presentation.ts";
import { statusLabels } from "./theme.ts";
import { themedStyles } from "./AppTheme.tsx";
export function SessionHeader({
  agent,
  online,
  busy,
  focused,
  onBack,
  onSwitch,
  onMore,
}: {
  agent: HerdrAgent;
  online: boolean;
  busy: boolean;
  focused: boolean;
  onBack(): void;
  onSwitch(): void;
  onMore(): void;
}) {
  const { colors, styles } = useStyles();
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
        <Text style={styles.backText}>‹</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="切换会话"
        disabled={busy}
        onPress={onSwitch}
        style={styles.title}
      >
        <Text numberOfLines={1} style={styles.name}>
          {titleOf(agent)} <Text style={styles.caret}>⌄</Text>
        </Text>
        <Text numberOfLines={1} style={styles.meta}>
          {[backendName(agent), machineOf(agent)].filter(Boolean).join(" · ")} ·{" "}
          {agent.agent ? agentForApp(agent.agent) : "Shell"}
        </Text>
      </Pressable>
      <View style={styles.statusGroup}>
        <View style={[styles.statusLight, { backgroundColor: status }]} />
        <Text style={[styles.status, { color: status }]}>
          {online ? statusLabels[agent.agent_status] : "离线"}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={focused ? "退出专注阅读" : "更多会话操作"}
        disabled={busy}
        onPress={onMore}
        style={styles.more}
      >
        <Text style={styles.moreText}>{focused ? "退出" : "•••"}</Text>
      </Pressable>
    </View>
  );
}
const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    header: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingRight: 4,
      paddingVertical: 1,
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
    backText: { fontSize: 31, color: colors.sessionAccent, lineHeight: 38 },
    title: { flex: 1, minHeight: 44, justifyContent: "center", gap: 1 },
    name: { fontSize: 16, fontWeight: "600", color: colors.sessionText },
    meta: { fontSize: 11, color: colors.sessionMeta },
    caret: { color: colors.sessionMeta },
    statusGroup: { flexDirection: "row", alignItems: "center", gap: 6 },
    statusLight: { width: 7, height: 7, borderRadius: 4 },
    status: { fontSize: 11, fontWeight: "600" },
    more: {
      minWidth: 44,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    moreText: { fontSize: 17, color: colors.sessionAccent, fontWeight: "600" },
  }),
);
