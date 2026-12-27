import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from "react";
import {
  Keyboard,
  Pressable,
  type GestureResponderEvent,
  useWindowDimensions,
  Platform,
  ScrollView,
  Text,
  View,
  StyleSheet,
  type TextStyle,
} from "react-native";
import { parseAnsi, type AnsiSegment } from "../vendor/collie/ansi.ts";
import {
  terminalPalette,
  terminalPaint,
  type SessionAppearance,
  type TerminalPalette,
  type TerminalBand,
} from "../appearance.ts";
import { optionColumns, tableColumnWidths } from "./terminalStructure.ts";
import { messageText, terminalBlocks, scaledFont } from "./terminalText.ts";
import { themedStyles } from "./AppTheme.tsx";
import { BoardIcon } from "./BoardIcon.tsx";
import { OutputCard } from "./OutputCard.tsx";
import type { SessionImage } from "../herdr/images.ts";
import type {
  TerminalChoices,
  TerminalOption,
} from "../herdr/terminalChoices.ts";
import { ImageReferenceCard } from "./ImageReferenceCard.tsx";

// A block can be a whole paragraph or a single styled row. Keep enough
// content for a tall phone and mount earlier blocks as the reader approaches.
const batchSize = 64;

function segmentStyle(
  segment: AnsiSegment,
  palette: TerminalPalette,
  band?: TerminalBand,
): TextStyle {
  const paint = terminalPaint(segment, palette, band);
  return {
    color: paint.foreground,
    backgroundColor: paint.background,
    fontWeight: segment.bold ? "700" : "400",
    fontStyle: segment.italic ? "italic" : "normal",
    textDecorationLine:
      segment.underline && segment.strike
        ? "underline line-through"
        : segment.underline
          ? "underline"
          : segment.strike
            ? "line-through"
            : "none",
  };
}

function distance(event: GestureResponderEvent) {
  const [a, b] = event.nativeEvent.touches;
  return a && b ? Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) : 0;
}

export const TerminalOutput = memo(function TerminalOutput({
  text,
  liveRuns,
  emptyLabel,
  fontSize,
  appearance,
  wrap = true,
  conversation = false,
  permissionID,
  manualInput = false,
  choices,
  onOption,
  history,
  onFont,
  onImage,
  imageLoader,
}: {
  text: string;
  liveRuns?: AnsiSegment[];
  emptyLabel?: string;
  fontSize: number;
  appearance?: SessionAppearance;
  wrap?: boolean;
  conversation?: boolean;
  permissionID?: string;
  manualInput?: boolean;
  choices?: TerminalChoices | null;
  onOption?(option: TerminalOption): void;
  onFont?(size: number): void;
  onImage?(path: string, image?: SessionImage): void;
  imageLoader?(path: string, signal: AbortSignal): Promise<SessionImage>;
  history?: {
    reading: boolean;
    changed: boolean;
    resumeLabel?: string;
    loading: boolean;
    error: string | null;
    canLoad: boolean;
    canHold: boolean;
    onHold(): void;
    onMore(): void;
    onResume(): void;
  };
}) {
  const { reading, changed, loading, error, canLoad, canHold } = history ?? {};
  const parsed = useMemo(() => liveRuns ?? parseAnsi(text), [text, liveRuns]);
  const { scheme, styles, colors } = useStyles();
  const palette = useMemo(
    () => terminalPalette(scheme, appearance),
    [scheme, appearance],
  );
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null);
  const pinch = useRef({ distance: 0, size: fontSize, next: fontSize });
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const viewport = useRef({ height: 0, content: 0, y: 0 });
  const dragging = useRef(false);
  const following = useRef(!reading);
  const live = permissionID && !reading ? choices : null;
  const promptRows = live?.promptRows;
  const touch = useRef<{ option: TerminalOption; x: number; y: number } | null>(
    null,
  );
  // A long command can be taller than the phone. Follow the terminal tail
  // so its actual options are visible, until the reader scrolls up.
  const bottom = useCallback(() => {
    scroll.current?.scrollToEnd({ animated: false });
  }, []);
  const lastText = useRef(text);
  const [limit, setLimit] = useState(batchSize);
  const previousFirst = useRef(0);
  // A live redraw can change text without changing its measured height.
  useLayoutEffect(() => {
    if (!reading) {
      // If earlier lines arrive while the user is reading a permission,
      // keep the old boundary until onContentSizeChange anchors the viewport.
      if (following.current || !text.endsWith(lastText.current))
        lastText.current = text;
      if (limit !== batchSize) setLimit(batchSize);
    }
  }, [reading, text, limit]);
  const unit = fontSize * fontScale * 0.61;
  const columns = wrap ? Math.max(12, Math.floor((width - 20) / unit)) : null;
  const permission = !!permissionID || manualInput;
  const blocks = useMemo(
    () =>
      terminalBlocks(
        parsed,
        columns,
        Boolean(onImage),
        permission,
        conversation,
        promptRows,
        live?.numbers,
      ),
    [
      parsed,
      columns,
      Boolean(onImage),
      permission,
      conversation,
      live,
      promptRows,
    ],
  );
  const windowSize =
    history && (reading || !permission)
      ? reading
        ? limit
        : batchSize
      : blocks.length;
  const first = Math.max(0, blocks.length - windowSize);
  useLayoutEffect(() => {
    if (!reading) previousFirst.current = first;
  }, [reading, first]);
  const onHold = history?.onHold;
  const output = useMemo(() => {
    const base = [
      styles.output,
      {
        fontSize,
        lineHeight: Math.ceil(fontSize * 1.29),
        color: palette.foreground,
      },
    ];
    const optionStyle = [base, { lineHeight: Math.ceil(fontSize * 1.4) }];
    if (!blocks.length)
      return (
        <Text style={[base, styles.rows, { color: palette.muted }]}>
          {emptyLabel ?? (text ? "终端暂无输出" : "正在读取终端…")}
        </Text>
      );
    const runs = (
      segments: AnsiSegment[],
      band?: TerminalBand,
      header = false,
    ) =>
      segments.map((segment, j) => (
        <Text
          key={j}
          style={[
            segmentStyle(segment, palette, band),
            header && styles.heading,
          ]}
        >
          {Platform.OS === "ios"
            ? segment.text.replace(/⏺\uFE0F?/gu, "●").replaceAll("⎿", "└")
            : segment.text}
        </Text>
      ));
    const grid = { borderColor: palette.grid };
    return blocks.slice(first).map((block, offset) => {
      const i = first + offset;
      if (block.kind === "image") {
        if (!onImage) return null;
        return (
          <ImageReferenceCard
            key={block.path}
            path={block.path}
            palette={palette}
            onOpen={onImage}
            load={block.preview ? imageLoader : undefined}
          />
        );
      }
      if (block.kind === "card") {
        const identity = JSON.stringify([
          block.category,
          block.copy.split("\n", 1)[0],
        ]);
        return (
          <OutputCard
            key={`card:${identity}:${blocks.length - i}`}
            card={block}
            palette={palette}
            fontSize={fontSize}
            onExplore={() => {
              if (canHold && following.current) {
                following.current = false;
                onHold?.();
              }
            }}
          />
        );
      }
      if (block.kind === "rule") {
        const stroke = (weight: number) => (
          <View
            style={[
              styles.stroke,
              { backgroundColor: palette.muted, flex: weight },
            ]}
          />
        );
        return (
          <View
            key={i}
            style={[
              styles.rows,
              styles.rule,
              { minHeight: Math.ceil(unit * 2.1) },
            ]}
          >
            {stroke(block.left)}
            {block.label.length > 0 && (
              <Text selectable style={[base, styles.ruleLabel]}>
                {runs(block.label)}
              </Text>
            )}
            {block.right > 0 && stroke(block.right)}
          </View>
        );
      }
      if (block.kind === "table") {
        const widths = tableColumnWidths(block.widths, width - 22, unit);
        const table = (
          <View style={[styles.table, grid]}>
            {block.rows.map((row, r) => {
              const header = block.header && r === 0;
              return (
                <View
                  key={r}
                  style={[
                    styles.tableRow,
                    grid,
                    r > 0 && styles.rowLine,
                    header && { backgroundColor: palette.heading },
                  ]}
                >
                  {row.map((cell, c) => (
                    <View
                      key={c}
                      style={[
                        styles.cell,
                        grid,
                        c > 0 && styles.columnLine,
                        { width: widths[c] },
                      ]}
                    >
                      <Text selectable style={base}>
                        {runs(cell, undefined, header)}
                      </Text>
                    </View>
                  ))}
                </View>
              );
            })}
          </View>
        );
        return (
          <ScrollView
            key={i}
            horizontal
            style={styles.tableScroll}
            alwaysBounceHorizontal={false}
            pinchGestureEnabled={false}
          >
            {table}
          </ScrollView>
        );
      }
      const { segments, band } = block;
      if (block.option) {
        const option = block.option;
        const selected = band === "prompt";
        const parts = wrap && optionColumns(segments);
        return (
          <Pressable
            key={`row:${option.digit}`}
            accessibilityRole="button"
            accessibilityLabel={option.source.join(" ")}
            accessibilityState={{ selected, disabled: !onOption }}
            disabled={!onOption}
            onTouchStart={({ nativeEvent: e }) => {
              touch.current =
                onOption &&
                !dragging.current &&
                !pinch.current.distance &&
                e.touches.length === 1
                  ? { option, x: e.pageX, y: e.pageY }
                  : null;
            }}
            onTouchMove={({ nativeEvent: e }) => {
              const down = touch.current;
              if (
                down &&
                (e.touches.length !== 1 ||
                  Math.hypot(e.pageX - down.x, e.pageY - down.y) > 10)
              )
                touch.current = null;
            }}
            onTouchCancel={() => {
              touch.current = null;
            }}
            onLongPress={() => {
              touch.current = null;
            }}
            onPress={({ nativeEvent }) => {
              // A changed request, drag, pinch or long press is never a tap.
              // Assistive activation has no touch sequence.
              const down = touch.current;
              touch.current = null;
              if (
                !nativeEvent.touches ||
                (down?.option === option &&
                  !dragging.current &&
                  !pinch.current.distance)
              )
                onOption?.(option);
            }}
            style={({ pressed }) => [
              styles.rows,
              styles.option,
              (pressed || (wrap && selected)) && {
                backgroundColor: palette.bands.prompt,
              },
              pressed && styles.pressed,
            ]}
          >
            {parts ? (
              <View style={styles.columns}>
                <Text style={optionStyle}>{runs(parts.prefix, band)}</Text>
                <Text style={[optionStyle, styles.optionText]}>
                  {runs(parts.body, band)}
                </Text>
              </View>
            ) : (
              <Text style={base}>{runs(segments, band)}</Text>
            )}
          </Pressable>
        );
      }
      const chat = wrap && conversation && !block.literal;
      if (chat && band === "prompt") {
        const message = messageText(segments);
        if (message) {
          const footer = blocks[i + 1];
          if (
            message === "Ask Codex to do anything" &&
            i === blocks.length - 2 &&
            footer?.kind === "text" &&
            /^\s*(?:gpt-|o[134]\b)/i.test(
              footer.segments.map((s) => s.text).join(""),
            )
          )
            return null;
          return (
            <View
              key={i}
              style={[styles.bubble, { backgroundColor: palette.bands.prompt }]}
            >
              <Text
                selectable
                style={{
                  color: palette.foreground,
                  fontSize: fontSize + 2,
                  lineHeight: Math.ceil((fontSize + 2) * 1.45),
                }}
              >
                {message}
              </Text>
            </View>
          );
        }
      }
      // Respect spacing in aligned output even if a table has no borders.
      const prose =
        chat &&
        !band &&
        !/\S(?: {3,}|\t)\S/.test(segments.map((s) => s.text).join(""));
      return (
        <View
          key={block.promptStart ? `prompt:${permissionID}` : i}
          style={[
            styles.rows,
            block.promptStart && wrap && i > 0 && styles.promptGap,
            prose && styles.reply,
            band && { backgroundColor: palette.bands[band] },
            band === "prompt" && styles.prompt,
          ]}
        >
          {band === "prompt" ? (
            <View
              style={[styles.edge, { backgroundColor: palette.promptEdge }]}
            />
          ) : null}
          <Text
            selectable
            numberOfLines={block.separator ? 1 : undefined}
            ellipsizeMode={block.separator ? "clip" : undefined}
            style={
              prose
                ? {
                    color: palette.foreground,
                    fontSize: fontSize + 1,
                    lineHeight: Math.ceil((fontSize + 1) * 1.48),
                  }
                : base
            }
          >
            {runs(segments, band)}
          </Text>
        </View>
      );
    });
  }, [
    text,
    emptyLabel,
    wrap,
    conversation,
    blocks,
    first,
    fontSize,
    palette,
    styles,
    width,
    unit,
    canHold,
    onHold,
    onImage,
    imageLoader,
    permissionID,
    onOption,
  ]);

  useEffect(() => {
    following.current = !reading;
    if (!reading) bottom();
  }, [bottom, reading, permissionID, wrap]);
  useEffect(() => {
    const followKeyboard = () => {
      if (following.current) bottom();
    };
    const show = Keyboard.addListener("keyboardDidShow", followKeyboard);
    const hide = Keyboard.addListener("keyboardDidHide", followKeyboard);
    return () => {
      show.remove();
      hide.remove();
    };
  }, [bottom]);
  const finishPinch = () => {
    if (pinch.current.distance) onFont?.(pinch.current.next);
    pinch.current.distance = 0;
    setZoom(null);
  };
  const resume = () => {
    dragging.current = false;
    following.current = true;
    history?.onResume();
    bottom();
  };
  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={[styles.container, { backgroundColor: palette.background }]}
      onMoveShouldSetResponderCapture={(event) =>
        Boolean(onFont) && distance(event) > 0
      }
      onResponderGrant={(event) => {
        touch.current = null;
        dragging.current = false;
        pinch.current = {
          distance: distance(event),
          size: fontSize,
          next: fontSize,
        };
        setZoom(fontSize);
      }}
      onResponderMove={(event) => {
        const start = pinch.current;
        const span = distance(event);
        if (!start.distance || !span) return;
        start.next = scaledFont(start.size, span / start.distance);
        setZoom(start.next);
      }}
      onResponderRelease={finishPinch}
      onResponderTerminate={finishPinch}
      onResponderTerminationRequest={() => !pinch.current.distance}
    >
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        style={styles.container}
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        pinchGestureEnabled={false}
        alwaysBounceVertical
        scrollEnabled={zoom === null}
        scrollEventThrottle={32}
        indicatorStyle={scheme === "dark" ? "white" : "black"}
        onScrollBeginDrag={({ nativeEvent }) => {
          touch.current = null;
          dragging.current = true;
          viewport.current.y = nativeEvent.contentOffset.y;
        }}
        onScrollEndDrag={() => {
          dragging.current = false;
        }}
        onMomentumScrollBegin={() => {
          touch.current = null;
          dragging.current = true;
        }}
        onMomentumScrollEnd={() => {
          dragging.current = false;
        }}
        onScroll={({
          nativeEvent: { contentOffset, contentSize, layoutMeasurement },
        }) => {
          const view = viewport.current;
          const y = contentOffset.y;
          const delta = y - view.y;
          view.y = y;
          if (
            !dragging.current ||
            pinch.current.distance ||
            Math.abs(layoutMeasurement.height - view.height) > 1 ||
            Math.abs(contentSize.height - view.content) > 1
          )
            return;
          const remaining = contentSize.height - y - layoutMeasurement.height;
          // Scroll freely through a long prompt. Only pulling beyond the top
          // enters read-only history.
          if (permission && !reading && y >= -24) {
            following.current = remaining < 8;
            return;
          }
          if (delta < 0 && (remaining > 20 || y < -24) && canHold) {
            if (following.current || (permission && !reading && y < -24)) {
              following.current = false;
              onHold?.();
            }
            if (first > 0) {
              if (y < layoutMeasurement.height) setLimit(limit + batchSize);
            } else if (y < 140 && canLoad && !loading && !error) {
              // Leave room for the next page even if we already mounted
              // exactly one batch. Keep all currently visible blocks.
              setLimit(blocks.length + batchSize);
              history?.onMore();
            }
          } else if (reading && delta > 0 && y > 0 && remaining < 8) resume();
        }}
        onLayout={({
          nativeEvent: {
            layout: { height },
          },
        }) => {
          const view = viewport.current;
          const previousHeight = view.height;
          view.height = height;
          if (height !== previousHeight && following.current) bottom();
        }}
        onContentSizeChange={(_, height) => {
          const view = viewport.current;
          const previousHeight = view.content;
          view.content = height;
          // Extra rows are prepended, so compensate by their measured height,
          // including every wrapped line, instead of counting terminal rows.
          if (following.current) bottom();
          else if (
            previousHeight &&
            height > previousHeight &&
            (first < previousFirst.current ||
              (text !== lastText.current && text.endsWith(lastText.current)))
          ) {
            view.y = Math.max(0, view.y) + height - previousHeight;
            scroll.current?.scrollTo({ y: view.y, animated: false });
          }
          previousFirst.current = first;
          lastText.current = text;
        }}
      >
        {wrap ? (
          <View style={styles.page}>{output}</View>
        ) : (
          <ScrollView
            horizontal
            pinchGestureEnabled={false}
            contentContainerStyle={styles.page}
          >
            <View>{output}</View>
          </ScrollView>
        )}
      </ScrollView>
      {reading && (loading || error) ? (
        <Pressable
          accessibilityRole="button"
          disabled={loading}
          onPress={history?.onMore}
          style={[styles.pill, styles.notice]}
        >
          <Text style={styles.label}>
            {loading ? "正在读取更早的输出…" : error}
          </Text>
        </Pressable>
      ) : null}
      {reading ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            history?.resumeLabel ??
            (changed ? "有新输出，回到最新" : "回到最新输出")
          }
          onPress={resume}
          style={styles.follow}
        >
          <View
            style={[
              styles.badge,
              (changed || history?.resumeLabel) && styles.fresh,
            ]}
          >
            <BoardIcon
              name="down"
              color={
                changed || history?.resumeLabel
                  ? colors.sessionDock
                  : colors.sessionText
              }
              size={16}
            />
            <Text
              style={[
                styles.followText,
                (changed || history?.resumeLabel) && styles.freshText,
              ]}
            >
              {history?.resumeLabel ?? (changed ? "有新输出" : "回到最新")}
            </Text>
          </View>
        </Pressable>
      ) : null}
      {zoom !== null ? (
        <View pointerEvents="none" style={[styles.pill, styles.notice]}>
          <Text style={styles.label}>字号 {zoom}</Text>
        </View>
      ) : null}
    </View>
  );
});

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    container: { flex: 1 },
    page: { paddingVertical: 6, minWidth: "100%" },
    rows: { paddingHorizontal: 10 },
    promptGap: { marginTop: 10 },
    columns: { flexDirection: "row", alignItems: "flex-start" },
    optionText: { flex: 1 },
    option: { minHeight: 44, paddingVertical: 8, justifyContent: "center" },
    pressed: { opacity: 0.65 },
    rule: { flexDirection: "row", alignItems: "center", gap: 7 },
    stroke: { minWidth: 8, height: 1, opacity: 0.55 },
    ruleLabel: { flexShrink: 1 },
    tableScroll: { marginHorizontal: 10, marginVertical: 4, flexGrow: 0 },
    table: { borderRadius: 6, borderWidth: 1, overflow: "hidden" },
    tableRow: { flexDirection: "row" },
    rowLine: { borderTopWidth: StyleSheet.hairlineWidth },
    columnLine: { borderLeftWidth: StyleSheet.hairlineWidth },
    cell: { paddingHorizontal: 8, paddingVertical: 6 },
    heading: { fontWeight: "700" },
    bubble: {
      alignSelf: "flex-end",
      marginHorizontal: 14,
      marginVertical: 12,
      paddingVertical: 10,
      paddingHorizontal: 14,
      borderRadius: 18,
      borderBottomRightRadius: 5,
      maxWidth: "88%",
    },
    reply: { paddingHorizontal: 16 },
    prompt: { paddingVertical: 4 },
    edge: { position: "absolute", top: 0, bottom: 0, left: 0, width: 3 },
    output: {
      fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
      includeFontPadding: false,
    },
    pill: {
      minHeight: 44,
      justifyContent: "center",
      paddingHorizontal: 16,
      borderRadius: 22,
      backgroundColor: colors.panel,
      borderColor: colors.line,
      borderWidth: 1,
    },
    follow: {
      alignSelf: "center",
      minHeight: 44,
      justifyContent: "center",
      paddingHorizontal: 10,
    },
    badge: {
      flexDirection: "row",
      alignItems: "center",
      gap: 5,
      paddingVertical: 6,
      paddingHorizontal: 13,
      backgroundColor: colors.sessionDock,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.sessionLine,
      borderRadius: 20,
    },
    fresh: {
      backgroundColor: colors.sessionAccent,
      borderColor: colors.sessionAccent,
    },
    followText: { color: colors.sessionText, fontSize: 13, fontWeight: "600" },
    freshText: { color: colors.sessionDock },
    notice: { position: "absolute", alignSelf: "center", top: 8 },
    label: { color: colors.accent, fontSize: 13, fontWeight: "600" },
  }),
);
