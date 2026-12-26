import { useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { plainScreen } from "../herdr/screen.ts";
import type { TerminalInput } from "../herdr/terminalInput.ts";
import { themedStyles } from "./AppTheme.tsx";
import { ApprovalReview, ApprovalSummary } from "./ApprovalReview.tsx";
import { beforeInputPreview, inputReview } from "./codexApproval.ts";
import { TerminalOutput } from "./TerminalOutput.tsx";

// Read-only fallback for older Hubs. This screen has no dialog or answer IDs.
export function TerminalInputReview({
  input,
  original,
  context,
  fontSize,
  onManual,
}: {
  input: TerminalInput;
  original: string;
  context: string;
  fontSize: number;
  onManual(): void;
}) {
  const { styles } = useStyles();
  const [raw, setRaw] = useState(false);
  const [details, setDetails] = useState(false);
  const review = inputReview(input);
  const compact = !details && !raw;
  return (
    <View style={styles.page}>
      {compact ? (
        <TerminalOutput
          text={beforeInputPreview(context, original)}
          compactReview
          conversation
          fontSize={fontSize}
        />
      ) : (
        <ScrollView key={raw ? "raw" : "review"} alwaysBounceVertical={false}>
          {raw ? (
            <Text
              selectable
              style={[
                styles.code,
                { fontSize, lineHeight: Math.ceil(fontSize * 1.55) },
              ]}
            >
              {plainScreen(original)}
            </Text>
          ) : (
            <ApprovalReview
              review={review}
              fontSize={fontSize}
              onOriginal={() => setRaw(true)}
            />
          )}
        </ScrollView>
      )}
      <View style={styles.dock}>
        {compact && (
          <ApprovalSummary review={review} onExpand={() => setDetails(true)} />
        )}
        <View style={styles.legacy}>
          <Text style={styles.meta}>未核实选项，请手动选择</Text>
          <Pressable
            accessibilityRole="button"
            style={styles.link}
            onPress={onManual}
          >
            <Text style={styles.linkText}>终端按键</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            style={styles.link}
            onPress={() => (raw ? setRaw(false) : setDetails(!details))}
          >
            <Text style={styles.linkText}>
              {raw ? "返回" : details ? "收起" : "详情"}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.sessionBar },
    dock: {
      paddingHorizontal: 20,
      paddingVertical: 8,
      backgroundColor: colors.sessionDock,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.sessionLine,
    },
    link: { minHeight: 44, justifyContent: "center", paddingHorizontal: 3 },
    linkText: { color: colors.sessionAccent, fontSize: 14, fontWeight: "500" },
    meta: {
      flexShrink: 1,
      fontSize: 12,
      color: colors.sessionMeta,
      lineHeight: 18,
    },
    code: {
      padding: 16,
      fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
      color: colors.sessionText,
    },
    legacy: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
  }),
);
