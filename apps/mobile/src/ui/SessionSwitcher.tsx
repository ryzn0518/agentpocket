import { useState } from "react";
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { HerdrAgent } from "../herdr/contracts.ts";
import { machineOf, titleOf } from "../herdr/presentation.ts";
import { SwipeModal } from "./BackSwipeArea.tsx";
import { AgentCard } from "./AgentCard.tsx";
import { BoardIcon } from "./BoardIcon.tsx";
import { switchTargets, type SwitchFilter } from "./sessionNavigation.ts";
import type { SessionAppearance } from "../appearance.ts";
import { themedStyles } from "./AppTheme.tsx";

const tabs = {
  all: "全部",
  blocked: "待处理",
  recent: "最近",
  pinned: "置顶",
} as const;
const empty = {
  all: "没有其他会话",
  blocked: "没有其他待处理会话",
  recent: "还没打开过其他会话",
  pinned: "点会话旁的星标即可置顶",
};

export function SessionSwitcher({
  initialFilter,
  online,
  current,
  recent,
  agents,
  duplicates,
  pinned,
  disabled,
  onClose,
  onSelect,
  onPrepare,
  onPin,
  appearanceOf,
}: {
  initialFilter: SwitchFilter;
  online: boolean;
  current: HerdrAgent;
  recent: readonly string[];
  agents: readonly HerdrAgent[];
  duplicates: ReadonlySet<string>;
  pinned: ReadonlySet<string>;
  disabled: boolean;
  onClose(): void;
  onSelect(agent: HerdrAgent, blockedOnly: boolean): void;
  onPrepare(agent: HerdrAgent): void;
  onPin(agent: HerdrAgent): void;
  appearanceOf(agent: HerdrAgent): SessionAppearance | undefined;
}) {
  const { colors, styles, scheme } = useStyles();
  const [filter, setFilter] = useState(initialFilter);
  const [query, setQuery] = useState("");
  const targets = switchTargets(agents, current, recent, pinned, filter, query);
  return (
    <SwipeModal
      visible
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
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
            <View style={styles.fill}>
              <Text style={styles.title}>切换会话</Text>
              <Text numberOfLines={1} style={styles.caption}>
                当前 · {titleOf(current)} · {machineOf(current)}
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="关闭"
              onPress={onClose}
              style={styles.close}
            >
              <BoardIcon name="clear" color={colors.secondary} size={20} />
            </Pressable>
          </View>
          <View style={styles.search}>
            <BoardIcon name="search" color={colors.muted} size={18} />
            <TextInput
              accessibilityLabel="查找其他会话"
              value={query}
              onChangeText={setQuery}
              placeholder="搜项目、机器或 Agent"
              keyboardAppearance={scheme}
              placeholderTextColor={colors.muted}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              style={styles.input}
            />
            {!!query && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="清除搜索"
                onPress={() => setQuery("")}
                style={styles.close}
              >
                <BoardIcon name="clear" color={colors.secondary} size={16} />
              </Pressable>
            )}
          </View>
          <View style={styles.tabs}>
            {(Object.keys(tabs) as SwitchFilter[]).map((id) => (
              <Pressable
                key={id}
                accessibilityRole="tab"
                accessibilityState={{ selected: id === filter }}
                onPress={() => setFilter(id)}
                style={styles.tab}
              >
                <Text
                  maxFontSizeMultiplier={1.25}
                  style={[styles.label, filter === id && styles.active]}
                >
                  {tabs[id]}
                </Text>
              </Pressable>
            ))}
          </View>
          <FlatList
            key={filter + ":" + query.trim()}
            data={targets}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            keyExtractor={(item) => item.terminal_id}
            contentContainerStyle={styles.list}
            renderItem={({ item, index }) => (
              <AgentCard
                showAddress={duplicates.has(item.terminal_id)}
                first={index === 0}
                last={index === targets.length - 1}
                showMachine
                agent={item}
                appearance={appearanceOf(item)}
                pinned={pinned.has(item.terminal_id)}
                disabled={disabled || (!online && filter === "blocked")}
                onPrepare={() => onPrepare(item)}
                onOpen={() => onSelect(item, filter === "blocked")}
                onPin={() => onPin(item)}
              />
            )}
            ListEmptyComponent={
              <View style={styles.empty}>
                <Text style={styles.caption}>
                  {query.trim() ? "没有匹配的会话" : empty[filter]}
                </Text>
                {filter !== "all" && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setFilter("all")}
                    style={styles.close}
                  >
                    <Text style={styles.link}>
                      {query.trim() ? "在全部会话中搜索" : "查看全部会话"}
                    </Text>
                  </Pressable>
                )}
              </View>
            }
          />
        </SafeAreaView>
      </KeyboardAvoidingView>
    </SwipeModal>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: "#00000088",
      justifyContent: "flex-end",
    },
    sheet: {
      height: "86%",
      backgroundColor: colors.screen,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      overflow: "hidden",
    },
    header: {
      flexDirection: "row",
      alignItems: "center",
      paddingLeft: 20,
      paddingRight: 12,
      paddingTop: 18,
      paddingBottom: 14,
    },
    title: {
      color: colors.ink,
      fontSize: 21,
      fontWeight: "700",
      letterSpacing: -0.5,
    },
    caption: { color: colors.secondary, fontSize: 13, marginTop: 4 },
    close: {
      minWidth: 44,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    fill: { flex: 1 },
    search: {
      flexDirection: "row",
      alignItems: "center",
      borderRadius: 14,
      paddingLeft: 14,
      backgroundColor: colors.input,
      marginHorizontal: 16,
      gap: 8,
    },
    input: {
      flex: 1,
      color: colors.ink,
      fontSize: 16,
      minHeight: 44,
      paddingVertical: 0,
    },
    tabs: { flexDirection: "row", marginHorizontal: 16, marginVertical: 6 },
    tab: { flex: 1, minHeight: 44, justifyContent: "center" },
    label: {
      fontSize: 14,
      fontWeight: "500",
      textAlign: "center",
      color: colors.secondary,
      paddingVertical: 8,
      borderRadius: 16,
      overflow: "hidden",
    },
    active: {
      backgroundColor: colors.accent,
      color: colors.screen,
      fontWeight: "600",
    },
    link: { fontSize: 15, fontWeight: "600", color: colors.accent },
    list: { paddingHorizontal: 16, paddingBottom: 12 },
    empty: { alignItems: "center", paddingTop: 18 },
  }),
);
