import { useState } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { themedStyles } from "./AppTheme.tsx";
import { BoardIcon } from "./BoardIcon.tsx";
import { reviewSummary, type CodexReview } from "./codexApproval.ts";

const previewLines = 6;

function Command({
  code,
  fontSize,
  clipped,
}: {
  code: string;
  fontSize: number;
  clipped: boolean;
}) {
  const { styles } = useStyles();
  const [long, setLong] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const collapsed = long && !expanded;
  return (
    <View style={styles.panel}>
      <Text
        selectable={!collapsed}
        style={[
          styles.code,
          styles.command,
          { fontSize, lineHeight: Math.ceil(fontSize * 1.55) },
        ]}
        numberOfLines={
          expanded ? undefined : long ? previewLines : previewLines + 1
        }
        onTextLayout={
          long
            ? undefined
            : (event) => {
                // Count actual wrapped display lines. A single shell command can
                // occupy many phone screens even without a single newline.
                if (event.nativeEvent.lines.length > previewLines)
                  setLong(true);
              }
        }
      >
        {code}
      </Text>
      {long && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          style={styles.expand}
          onPress={() => setExpanded(!expanded)}
        >
          <Text style={styles.linkText}>
            {expanded ? "收起" : clipped ? "展开已有片段" : "展开查看"}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

export function ApprovalSummary({
  review,
  onExpand,
}: {
  review: CodexReview;
  onExpand(): void;
}) {
  const { styles, colors } = useStyles();
  const { title, input } = review;
  const icon = input ? "keyboard" : title === "修改文件" ? "code" : "terminal";
  const summary = reviewSummary(review);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="展开授权详情"
      onPress={onExpand}
      style={styles.summary}
    >
      <View style={styles.summaryHeading}>
        <BoardIcon name={icon} size={18} color={colors.sessionAccent} />
        <Text style={styles.summaryTitle}>{summary.title}</Text>
        {!!summary.location && (
          <Text style={styles.meta}>{summary.location}</Text>
        )}
        {!!summary.caution && (
          <Text style={styles.note}>{summary.caution}</Text>
        )}
      </View>
      <Text
        style={[styles.code, styles.snippet]}
        numberOfLines={title === "修改文件" ? 1 : 2}
        ellipsizeMode={title === "修改文件" ? "middle" : "tail"}
      >
        {summary.snippet}
      </Text>
    </Pressable>
  );
}

export function ApprovalReview({
  review,
  fontSize,
  onOriginal,
}: {
  review: CodexReview;
  fontSize: number;
  onOriginal(): void;
}) {
  const { styles, colors } = useStyles();
  const { width, fontScale } = useWindowDimensions();
  const [showTools, setShowTools] = useState(false);
  const { input, title, reason, environment, clipped, code, tools } = review;
  const icon = input ? "keyboard" : title === "修改文件" ? "code" : "terminal";
  const local = /^Environment:\s*local$/.test(environment);
  const mono = [
    styles.code,
    { fontSize, lineHeight: Math.ceil(fontSize * 1.55) },
  ];
  return (
    <View style={styles.root}>
      {tools && (
        <View style={styles.tools}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              (showTools ? "收起" : "展开") + tools.count + "条工具记录"
            }
            accessibilityState={{ expanded: showTools }}
            onPress={() => setShowTools(!showTools)}
            style={styles.toolsHeading}
          >
            <Text style={styles.meta}>{tools.count} 条工具记录</Text>
            <Text style={styles.linkText}>{showTools ? "收起" : "展开"}</Text>
          </Pressable>
          {showTools && (
            <Text selectable style={[mono, styles.toolText]}>
              {tools.text}
            </Text>
          )}
        </View>
      )}
      <View style={styles.heading}>
        <BoardIcon name={icon} size={21} color={colors.sessionAccent} />
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        {local && <Text style={styles.meta}>· 本地</Text>}
        <View style={styles.fill} />
        <Pressable
          accessibilityRole="button"
          accessibilityHint="查看完整终端画面和原始选项"
          style={styles.link}
          onPress={onOriginal}
        >
          <Text style={styles.linkText}>查看原文</Text>
        </Pressable>
      </View>
      {!!environment && !local && (
        <Text selectable style={styles.meta}>
          {environment}
        </Text>
      )}
      {!!reason && (
        <Text selectable style={[styles.reason, input && styles.warning]}>
          {reason}
        </Text>
      )}
      {input?.enter && (
        <Text style={styles.note}>末尾含换行，发送后可能直接执行。</Text>
      )}
      {clipped && (
        <Text accessibilityRole="alert" style={styles.warning}>
          Codex 折叠了部分命令。请在电脑终端按 Ctrl+A 查看全文。
        </Text>
      )}
      {input ? (
        <View style={styles.panel}>
          <View style={styles.script}>
            {input.lines.map((line, i) => (
              <View style={styles.row} key={i}>
                <Text accessible={false} style={[mono, styles.number]}>
                  {i + 1}
                </Text>
                <Text selectable style={[mono, styles.fill]}>
                  {line}
                </Text>
              </View>
            ))}
          </View>
        </View>
      ) : (
        <Command
          key={[width, fontScale, fontSize].join("/")}
          code={code}
          fontSize={fontSize}
          clipped={clipped}
        />
      )}
      {input?.wrapped && (
        <Text style={styles.meta}>已保留终端折行。可查看原文核对输入。</Text>
      )}
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    summary: {
      paddingVertical: 6,
      gap: 4,
      minHeight: 48,
    },
    summaryHeading: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      columnGap: 8,
      rowGap: 2,
    },
    summaryTitle: {
      color: colors.sessionText,
      fontSize: 16,
      fontWeight: "600",
    },
    snippet: { color: colors.sessionMeta, fontSize: 13, lineHeight: 19 },
    root: {
      paddingHorizontal: 18,
      paddingTop: 6,
      paddingBottom: 14,
      gap: 12,
      backgroundColor: colors.sessionBar,
    },
    heading: { flexDirection: "row", alignItems: "center", gap: 8 },
    title: {
      color: colors.sessionText,
      fontSize: 19,
      fontWeight: "600",
      letterSpacing: -0.3,
      flexShrink: 1,
    },
    fill: { flex: 1 },
    link: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 3 },
    linkText: { color: colors.sessionAccent, fontSize: 14, fontWeight: "500" },
    reason: { fontSize: 16, lineHeight: 25, color: colors.sessionText },
    warning: {
      borderRadius: 10,
      overflow: "hidden",
      backgroundColor: colors.attention,
      padding: 12,
      color: colors.blocked,
      fontSize: 14,
      lineHeight: 21,
    },
    note: { color: colors.blocked, fontSize: 13, lineHeight: 20 },
    panel: {
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.sessionLine,
      backgroundColor: colors.sessionLine + "38",
    },
    command: { margin: 14 },
    expand: {
      minHeight: 44,
      flexDirection: "row",
      gap: 5,
      justifyContent: "center",
      alignItems: "center",
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.sessionLine,
    },
    tools: {
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.sessionLine,
      paddingBottom: 6,
    },
    toolsHeading: {
      minHeight: 44,
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "center",
    },
    toolText: { paddingBottom: 12, color: colors.sessionMeta },
    meta: { fontSize: 13, color: colors.sessionMeta, lineHeight: 20 },
    script: { paddingVertical: 12, paddingRight: 12, gap: 5 },
    row: { flexDirection: "row", gap: 12 },
    code: {
      fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
      color: colors.sessionText,
    },
    number: {
      minWidth: 29,
      textAlign: "right",
      color: colors.sessionMeta,
      opacity: 0.78,
    },
  }),
);
