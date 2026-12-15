import {
  Modal,
  Pressable,
  SectionList,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { HerdrAgent } from "../herdr/contracts.ts";
import { boardSections } from "../herdr/presentation.ts";
import { AgentCard } from "./AgentCard.tsx";
import { statusTitles } from "./StatusBoard.tsx";
import type { SessionAppearance } from "../appearance.ts";
import { themedStyles } from "./AppTheme.tsx";

export function SessionSwitcher({
  visible,
  agents,
  pinned,
  disabled,
  onClose,
  onSelect,
  onPin,
  appearanceOf,
}: {
  visible: boolean;
  agents: readonly HerdrAgent[];
  pinned: ReadonlySet<string>;
  disabled: boolean;
  onClose(): void;
  onSelect(agent: HerdrAgent): void;
  onPin(agent: HerdrAgent): void;
  appearanceOf(agent: HerdrAgent): SessionAppearance | undefined;
}) {
  const { colors, scheme, styles } = useStyles();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <Pressable
          accessibilityLabel="关闭会话切换"
          accessibilityRole="button"
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <SafeAreaView
          edges={["bottom"]}
          accessibilityViewIsModal
          style={styles.sheet}
        >
          <View style={styles.header}>
            <Text style={styles.title}>切换会话</Text>
            <Pressable
              accessibilityRole="button"
              onPress={onClose}
              style={styles.close}
            >
              <Text style={styles.closeLabel}>关闭</Text>
            </Pressable>
          </View>
          <SectionList
            sections={boardSections(agents, "全部", "", pinned)}
            keyExtractor={(item) => item.terminal_id}
            contentContainerStyle={styles.list}
            stickySectionHeadersEnabled={false}
            renderSectionHeader={({ section }) => (
              <Text style={[styles.section, { color: colors[section.status] }]}>
                {statusTitles[section.status]} · {section.data.length}
              </Text>
            )}
            renderItem={({ item }) => (
              <AgentCard
                agent={item}
                appearance={appearanceOf(item)}
                pinned={pinned.has(item.terminal_id)}
                disabled={disabled}
                onOpen={() => onSelect(item)}
                onPin={() => onPin(item)}
              />
            )}
            ListEmptyComponent={<Text style={styles.section}>暂无会话</Text>}
          />
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: "#00000099",
      justifyContent: "flex-end",
    },
    sheet: {
      height: "82%",
      backgroundColor: colors.panel,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      overflow: "hidden",
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingTop: 12,
    },
    title: { color: colors.ink, fontSize: 22, fontWeight: "600" },
    close: {
      minHeight: 44,
      minWidth: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    closeLabel: { color: colors.accent, fontSize: 14 },
    list: { paddingHorizontal: 20, paddingBottom: 24 },
    section: {
      fontSize: 14,
      color: colors.secondary,
      paddingTop: 24,
      paddingBottom: 8,
      fontWeight: "600",
    },
  }),
);
