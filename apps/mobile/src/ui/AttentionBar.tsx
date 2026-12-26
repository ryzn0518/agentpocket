import { useLayoutEffect, useRef, useState } from "react";
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
  useAnimatedValue,
  type GestureResponderEvent,
} from "react-native";
import type { HerdrAgent } from "../herdr/contracts.ts";
import { machineOf, titleOf } from "../herdr/presentation.ts";
import { BoardIcon } from "./BoardIcon.tsx";
import { themedStyles } from "./AppTheme.tsx";
import {
  attentionQueue,
  neighbor,
  swipeDirection,
  type Direction,
} from "./attentionQueue.ts";

type Drag = {
  x: number;
  y: number;
  previous?: string;
  next?: string;
  direction?: Direction;
};

export function AttentionBar({
  blocked,
  current,
  disabled,
  onSelect,
  onPrepare,
  onList,
}: {
  blocked: readonly HerdrAgent[];
  current: string;
  disabled: boolean;
  onSelect(agent: HerdrAgent): void;
  onPrepare(agent: HerdrAgent): void;
  onList(): void;
}) {
  const { styles, colors } = useStyles();
  const order = useRef<string[]>([]);
  const drag = useRef<Drag | null>(null);
  const offset = useAnimatedValue(0);
  const [preview, setPreview] = useState<string>();
  const count =
    blocked.length -
    Number(blocked.some((agent) => agent.terminal_id === current));
  const visible = count > 0;
  const queue = attentionQueue(order.current, blocked, current);
  const nextID = neighbor(queue, current, "next");
  const next = blocked.find((a) => a.terminal_id === nextID);
  const target = blocked.find((agent) => agent.terminal_id === preview);
  useLayoutEffect(() => {
    order.current = queue;
  }, [queue]);

  function reset() {
    drag.current = null;
    setPreview(undefined);
    offset.setValue(0);
  }
  useLayoutEffect(() => {
    reset();
  }, [current, disabled, visible]);

  function select(id?: string) {
    const agent = blocked.find((item) => item.terminal_id === id);
    if (agent && !disabled && id !== current) onSelect(agent);
  }

  function move({ nativeEvent: e }: GestureResponderEvent) {
    const start = drag.current;
    if (!start) return;
    const dx = e.pageX - start.x;
    const dy = e.pageY - start.y;
    const direction = dx < 0 ? "next" : "previous";
    if (
      e.touches.length > 1 ||
      Math.abs(dx) < Math.abs(dy) * 1.5 ||
      (start.direction && start.direction !== direction)
    )
      return reset();
    if (!start.direction) {
      const destination = blocked.find(
        (agent) => agent.terminal_id === start[direction],
      );
      if (destination) onPrepare(destination);
    }
    start.direction = direction;
    setPreview(start[direction]);
    offset.setValue(Math.max(-24, Math.min(24, dx / 3)));
  }

  if (!visible) return null;
  const arrow = (direction: Direction) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        direction === "next" ? "下一个待处理会话" : "上一个待处理会话"
      }
      disabled={disabled}
      onPressIn={() => {
        const destination = blocked.find(
          (agent) =>
            agent.terminal_id === neighbor(order.current, current, direction),
        );
        if (destination) onPrepare(destination);
      }}
      onPress={() => {
        const start = drag.current;
        reset();
        select(
          start
            ? start[direction]
            : neighbor(order.current, current, direction),
        );
      }}
      style={styles.arrow}
    >
      <BoardIcon
        name={direction === "next" ? "forward" : "back"}
        size={19}
        color={colors.sessionText}
      />
    </Pressable>
  );
  return (
    <View style={styles.dock}>
      <View
        style={[styles.row, disabled && styles.disabled]}
        onStartShouldSetResponderCapture={({ nativeEvent: e }) => {
          // Freeze the destinations under the finger while snapshots update.
          drag.current =
            !disabled && e.touches.length === 1
              ? {
                  x: e.pageX,
                  y: e.pageY,
                  previous: neighbor(order.current, current, "previous"),
                  next: neighbor(order.current, current, "next"),
                }
              : null;
          return false;
        }}
        onMoveShouldSetResponderCapture={({ nativeEvent: e }) => {
          const start = drag.current;
          return Boolean(
            start &&
            Math.max(
              Math.abs(e.pageX - start.x),
              Math.abs(e.pageY - start.y),
            ) >= 8,
          );
        }}
        onResponderGrant={move}
        onResponderStart={({ nativeEvent }) => {
          if (nativeEvent.touches.length !== 1) reset();
        }}
        onResponderMove={move}
        onResponderTerminate={reset}
        onResponderReject={reset}
        onResponderRelease={({ nativeEvent: e }) => {
          const start = drag.current;
          reset();
          if (!start) return;
          const direction = swipeDirection(
            e.pageX - start.x,
            e.pageY - start.y,
          );
          if (direction && direction === start.direction)
            select(start[direction]);
        }}
      >
        {arrow("previous")}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`还有 ${count} 个待处理会话`}
          accessibilityHint="点按可搜索或切换会话，左滑下一个，右滑上一个"
          disabled={disabled}
          style={styles.center}
          onPress={() => {
            reset();
            onList();
          }}
        >
          <Animated.View
            style={[styles.label, { transform: [{ translateX: offset }] }]}
          >
            <Text numberOfLines={1} style={styles.title}>
              {target ? titleOf(target) : `还有 ${count} 个待处理`}
            </Text>
            <Text numberOfLines={1} style={styles.hint}>
              {target
                ? machineOf(target)
                : next
                  ? `下一个 · ${titleOf(next)}`
                  : "左右滑动切换"}
            </Text>
          </Animated.View>
        </Pressable>
        {arrow("next")}
      </View>
    </View>
  );
}
const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    dock: { backgroundColor: colors.sessionDock, paddingHorizontal: 12 },
    row: {
      minHeight: 44,
      flexDirection: "row",
      alignItems: "center",
      borderTopColor: colors.sessionLine,
      borderTopWidth: StyleSheet.hairlineWidth,
    },
    arrow: {
      width: 44,
      minHeight: 44,
      justifyContent: "center",
      alignItems: "center",
    },

    center: {
      flex: 1,
      minHeight: 44,
      justifyContent: "center",
      overflow: "hidden",
    },
    label: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
    },
    title: {
      fontSize: 14,
      fontWeight: "600",
      color: colors.blocked,
      maxWidth: "48%",
    },
    hint: { fontSize: 12, color: colors.sessionMeta, flexShrink: 1 },
    disabled: { opacity: 0.5 },
  }),
);
