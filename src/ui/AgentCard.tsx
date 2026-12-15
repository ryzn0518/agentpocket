import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { HerdrAgent } from "../herdr/contracts.ts";
import {
  agentForApp,
  backendName,
  machineOf,
  titleOf,
} from "../herdr/presentation.ts";
import { themedStyles } from "./AppTheme.tsx";
import {
  terminalPalette,
  readableColor,
  type SessionAppearance,
} from "../appearance.ts";
import { statusTitles } from "./StatusBoard.tsx";

export function AgentCard({
  agent,
  pinned,
  onPin,
  onOpen,
  disabled,
  appearance,
}: {
  agent: HerdrAgent;
  pinned: boolean;
  onPin(): void;
  onOpen(): void;
  disabled: boolean;
  appearance?: SessionAppearance;
}) {
  const { colors, scheme, styles } = useStyles();
  const palette = appearance ? terminalPalette(scheme, appearance) : null;
  const statusColor = palette
    ? readableColor(colors[agent.agent_status], palette.background)
    : colors[agent.agent_status];
  return (
    <View
      style={[
        styles.row,
        agent.agent_status === "blocked" && styles.attention,
        palette && { backgroundColor: palette.background },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${backendName(agent) ?? ""} ${titleOf(agent)}，${statusTitles[agent.agent_status]}，${agent.pane_id}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onOpen}
        style={({ pressed }) => [styles.body, pressed && styles.pressed]}
      >
        <View style={styles.titleRow}>
          <Text
            numberOfLines={2}
            style={[styles.title, palette && { color: palette.foreground }]}
          >
            {titleOf(agent)}
          </Text>
        </View>
        {agent.title && agent.title !== titleOf(agent) ? (
          <Text
            numberOfLines={2}
            style={[styles.subtitle, palette && { color: palette.muted }]}
          >
            {agent.title}
          </Text>
        ) : null}
        <View style={styles.details}>
          <View style={styles.statusGroup}>
            <View style={[styles.dot, { backgroundColor: statusColor }]} />
            <Text style={[styles.status, { color: statusColor }]}>
              {statusTitles[agent.agent_status]}
            </Text>
          </View>
          <Text
            numberOfLines={1}
            style={[styles.agent, palette && { color: palette.muted }]}
          >
            {agent.agent ? agentForApp(agent.agent) : "Shell"}
          </Text>
          {pinned && (
            <Text style={[styles.meta, palette && { color: palette.muted }]}>
              已置顶
            </Text>
          )}
        </View>
        <Text
          numberOfLines={1}
          style={[styles.meta, palette && { color: palette.muted }]}
        >
          {backendName(agent) ?? "机器"} · {machineOf(agent)}
        </Text>
        <Text
          numberOfLines={2}
          style={[styles.address, palette && { color: palette.muted }]}
        >
          {agent.backend === "rex"
            ? `Block · ${agent.pane_id.slice(-8)}`
            : agent.pane_id}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          pinned ? `取消置顶 ${titleOf(agent)}` : `置顶 ${titleOf(agent)}`
        }
        accessibilityState={{ selected: pinned, disabled }}
        disabled={disabled}
        onPress={onPin}
        style={({ pressed }) => [styles.pin, pressed && styles.pressed]}
      >
        <Text
          style={[
            styles.star,
            {
              color: palette
                ? pinned
                  ? palette.accent
                  : palette.muted
                : pinned
                  ? colors.accent
                  : colors.muted,
            },
          ]}
        >
          {pinned ? "★" : "☆"}
        </Text>
      </Pressable>
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "flex-start",
      backgroundColor: colors.panel,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
      borderRadius: 12,
      marginBottom: 10,
    },
    attention: { backgroundColor: colors.attention },
    body: { flex: 1, minWidth: 0, padding: 14, paddingRight: 0, gap: 6 },
    titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
    title: {
      flex: 1,
      fontSize: 17,
      lineHeight: 24,
      fontWeight: "600",
      color: colors.ink,
    },
    subtitle: { fontSize: 14, lineHeight: 21, color: colors.secondary },
    meta: { fontSize: 12, lineHeight: 18, color: colors.muted },
    details: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      gap: 10,
    },
    statusGroup: { flexDirection: "row", alignItems: "center", gap: 5 },
    status: { fontSize: 12, lineHeight: 18, fontWeight: "600" },
    agent: {
      fontSize: 12,
      lineHeight: 18,
      color: colors.secondary,
      flexShrink: 1,
    },
    address: {
      fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
      fontSize: 11,
      lineHeight: 16,
      color: colors.muted,
    },
    dot: { width: 6, height: 6, borderRadius: 3 },
    pin: {
      marginTop: 4,
      minWidth: 44,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    star: { color: colors.muted, fontSize: 22 },
    pressed: { opacity: 0.65 },
  }),
);
