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
import { ApprovalReview } from "./ApprovalReview.tsx";
import { inputReview } from "./codexApproval.ts";

// Read-only fallback for older Hubs. This screen has no dialog or answer IDs.
export function TerminalInputReview({
  input,
  original,
  fontSize,
  onManual,
}: {
  input: TerminalInput;
  original: string;
  fontSize: number;
  onManual(): void;
}) {
  const { styles } = useStyles();
  const [raw, setRaw] = useState(false);
  return (
    <View style={styles.page}>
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
            review={inputReview(input)}
            fontSize={fontSize}
            onOriginal={() => setRaw(true)}
          />
        )}
      </ScrollView>
      <View style={styles.legacy}>
        {raw ? (
          <Pressable
            accessibilityRole="button"
            style={styles.link}
            onPress={() => setRaw(false)}
          >
            <Text style={styles.linkText}>返回预览</Text>
          </Pressable>
        ) : (
          <Text style={styles.meta}>当前 Hub 未提供快捷授权</Text>
        )}
        <Pressable
          accessibilityRole="button"
          style={styles.link}
          onPress={onManual}
        >
          <Text style={styles.linkText}>打开终端操作</Text>
        </Pressable>
      </View>
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.sessionBar },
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
      paddingHorizontal: 16,
    },
  }),
);
