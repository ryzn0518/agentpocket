import { useEffect, useMemo, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type TextStyle,
} from "react-native";
import { BoardIcon } from "./BoardIcon.tsx";
import * as Clipboard from "expo-clipboard";
import type { TerminalPalette } from "../appearance.ts";
import { terminalPaint } from "../appearance.ts";
import {
  cardSegments,
  previewLines,
  type ReadingCard,
} from "./readingStructure.ts";

export function OutputCard({
  card,
  palette,
  fontSize,
  onExplore,
}: {
  card: ReadingCard;
  palette: TerminalPalette;
  fontSize: number;
  onExplore(): void;
}) {
  const [wrap, setWrap] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const [copying, setCopying] = useState(false);
  useEffect(() => {
    setCopied(null);
  }, [card.copy]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    if (copying) return;
    setCopying(true);
    try {
      await Clipboard.setStringAsync(card.copy);
      setCopied("yes");
    } catch {
      setCopied("failed");
    } finally {
      setCopying(false);
    }
  };
  const segments = useMemo(
    () => cardSegments(card, expanded),
    [card, expanded],
  );
  const ink = { color: palette.foreground };
  const link = { color: palette.accent };
  const codeStyle: TextStyle = {
    color: palette.foreground,
    fontSize: Math.max(10, fontSize - 1),
    lineHeight: Math.ceil(fontSize * 1.4),
  };
  const content = (
    <Text
      selectable
      numberOfLines={
        !expanded && card.lines > previewLines ? previewLines : undefined
      }
      style={[styles.code, codeStyle]}
    >
      {segments.map((run, i) => {
        const paint = terminalPaint(run, palette);
        return (
          <Text
            key={i}
            style={{
              color: paint.foreground,
              backgroundColor: paint.background,
              fontWeight: run.bold ? "700" : "400",
              fontStyle: run.italic ? "italic" : "normal",
            }}
          >
            {run.text}
          </Text>
        );
      })}
    </Text>
  );
  return (
    <View style={[styles.card, { borderColor: palette.grid }]}>
      <View
        style={[
          styles.heading,
          { backgroundColor: palette.heading, borderColor: palette.grid },
        ]}
      >
        <BoardIcon
          name={card.category === "tool" ? "terminal" : "code"}
          color={palette.muted}
          size={17}
        />
        <Text numberOfLines={1} style={[styles.name, ink]}>
          {card.title}
        </Text>
        <Text style={[styles.caption, { color: palette.muted }]}>
          {card.lines} 行
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={wrap ? "按原行横向滚动" : "让长行自动换行"}
          onPress={() => {
            onExplore();
            setWrap(!wrap);
          }}
          style={styles.button}
        >
          <Text style={[styles.action, link]}>{wrap ? "横滑" : "换行"}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`复制${card.title}完整内容`}
          disabled={copying}
          onPress={() => void copy()}
          style={styles.button}
        >
          <Text accessibilityLiveRegion="polite" style={[styles.action, link]}>
            {copying
              ? "复制中…"
              : copied === "yes"
                ? "已复制"
                : copied === "failed"
                  ? "重试复制"
                  : "复制"}
          </Text>
        </Pressable>
      </View>

      {wrap ? (
        <View style={styles.body}>{content}</View>
      ) : (
        <ScrollView
          horizontal
          style={styles.scroll}
          alwaysBounceHorizontal={false}
          pinchGestureEnabled={false}
          contentContainerStyle={styles.scrollBody}
        >
          {content}
        </ScrollView>
      )}
      {card.lines > previewLines && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => {
            onExplore();
            setExpanded(!expanded);
          }}
          style={[styles.button, styles.expand]}
        >
          <Text style={[styles.action, link]}>
            {expanded ? "收起内容" : `展开全部 ${card.lines} 行`}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    overflow: "hidden",
    marginHorizontal: 14,
    marginVertical: 10,
  },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingLeft: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  scroll: { flexGrow: 0, marginHorizontal: 12 },
  scrollBody: { paddingVertical: 12 },
  caption: { fontSize: 12, marginRight: "auto" },
  name: { fontSize: 13, fontWeight: "600", flexShrink: 1 },
  button: {
    minWidth: 46,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 9,
  },
  action: { fontSize: 12, fontWeight: "600" },
  body: { padding: 12 },
  expand: { alignSelf: "center" },
  code: {
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
    includeFontPadding: false,
  },
});
