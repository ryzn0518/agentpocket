import { Pressable, StyleSheet, Text, View } from "react-native";
import type { HerdrAgent } from "../herdr/contracts.ts";
import {
  agentForApp,
  backendName,
  machineOf,
  titleOf,
} from "../herdr/presentation.ts";
import { themedStyles } from "./AppTheme.tsx";
import { BoardIcon } from "./BoardIcon.tsx";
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
  onPrepare,
  disabled,
  appearance,
  first,
  last,
  showMachine,
  groupedStatus,
  showAddress,
}: {
  agent: HerdrAgent;
  pinned: boolean;
  onPin(): void;
  onOpen(): void;
  onPrepare(): void;
  disabled: boolean;
  appearance?: SessionAppearance;
  first: boolean;
  last: boolean;
  showMachine?: boolean;
  groupedStatus?: boolean;
  showAddress: boolean;
}) {
  const { colors, scheme, styles } = useStyles();
  const palette = appearance ? terminalPalette(scheme, appearance) : null;
  const status = agent.agent_status;
  const statusColor = readableColor(
    colors[status],
    palette?.background ?? colors.panel,
  );
  const muted = palette?.muted ?? colors.muted;
  const title = titleOf(agent);
  const app = agent.agent ? agentForApp(agent.agent) : "Shell";
  const icon =
    app === "codex" || app === "claude"
      ? app
      : agent.agent
        ? "code"
        : "terminal";
  const tint =
    icon === "claude"
      ? scheme === "dark"
        ? "#ed906e"
        : "#d97757"
      : icon === "codex"
        ? colors.ink
        : icon === "code"
          ? colors.working
          : muted;
  const task = agent.title && agent.title !== title ? agent.title : null;
  const address =
    agent.backend === "rex"
      ? agent.pane_id.slice(-8)
      : agent.pane_id.split("/").pop();
  const subtitle = [
    !groupedStatus && showMachine && machineOf(agent),
    (!groupedStatus || agent.backend === "rex") && backendName(agent),
    icon === "code" && app !== title && app,
    (showAddress || !task) && title !== address && address,
    task || (title === address && app),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <View
      style={[
        styles.row,
        first && styles.first,
        last && styles.last,
        palette && { backgroundColor: palette.background },
      ]}
    >
      {!first && <View style={styles.separator} />}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          title,
          app,
          statusTitles[status],
          backendName(agent),
          agent.pane_id,
          task,
        ]
          .filter(Boolean)
          .join("，")}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPressIn={onPrepare}
        onPress={onOpen}
        style={({ pressed }) => [styles.body, pressed && styles.pressed]}
      >
        <BoardIcon
          name={icon}
          color={palette ? readableColor(tint, palette.background) : tint}
          size={24}
        />
        <View style={styles.text}>
          <View style={styles.titleRow}>
            <Text
              numberOfLines={1}
              ellipsizeMode="middle"
              style={[styles.title, palette && { color: palette.foreground }]}
            >
              {title}
            </Text>
            {groupedStatus ? (
              <Text
                numberOfLines={1}
                ellipsizeMode="middle"
                style={[
                  styles.machine,
                  {
                    color: palette?.muted ?? colors.secondary,
                    backgroundColor: palette?.heading ?? colors.input,
                  },
                ]}
              >
                {machineOf(agent)}
              </Text>
            ) : (
              <>
                <View style={[styles.dot, { backgroundColor: statusColor }]} />
                <Text
                  maxFontSizeMultiplier={1.3}
                  style={[styles.status, { color: statusColor }]}
                >
                  {statusTitles[status]}
                </Text>
              </>
            )}
          </View>
          <Text
            numberOfLines={1}
            style={[styles.subtitle, palette && { color: palette.muted }]}
          >
            {subtitle}
          </Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${pinned ? "取消置顶" : "置顶"} ${title}`}
        accessibilityState={{ selected: pinned, disabled }}
        disabled={disabled}
        onPress={onPin}
        style={({ pressed }) => [styles.pin, pressed && styles.pressed]}
      >
        <BoardIcon
          name={pinned ? "pinned" : "star"}
          color={pinned ? (palette?.accent ?? colors.accent) : muted}
          size={18}
        />
      </Pressable>
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", backgroundColor: colors.panel },
    first: { borderTopLeftRadius: 18, borderTopRightRadius: 18 },
    last: { borderBottomLeftRadius: 18, borderBottomRightRadius: 18 },
    separator: {
      position: "absolute",
      top: 0,
      left: 50,
      right: 14,
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.line,
    },
    body: {
      flex: 1,
      minWidth: 0,
      flexDirection: "row",
      alignItems: "center",
      paddingLeft: 14,
      paddingVertical: 11,
      gap: 12,
    },
    text: { flex: 1, gap: 2 },
    titleRow: { flexDirection: "row", alignItems: "center", gap: 5 },
    title: {
      flex: 1,
      fontSize: 16,
      lineHeight: 22,
      fontWeight: "600",
      color: colors.ink,
      letterSpacing: -0.25,
    },
    subtitle: {
      fontSize: 13,
      lineHeight: 18,
      color: colors.secondary,
    },
    machine: {
      maxWidth: "43%",
      fontSize: 11,
      fontWeight: "500",
      overflow: "hidden",
      paddingVertical: 3,
      paddingHorizontal: 8,
      borderRadius: 6,
    },
    status: { fontSize: 12, fontWeight: "500" },
    dot: { width: 6, height: 6, borderRadius: 3 },
    pin: {
      width: 44,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    pressed: { opacity: 0.6 },
  }),
);
