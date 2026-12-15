import { useState, useSyncExternalStore } from "react";
import {
  Alert,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import type { HerdrController } from "../herdr/controller.ts";
import type { ProfileInput, ProfileSummary } from "../herdr/profiles.ts";
import { themedStyles } from "./AppTheme.tsx";
import { readConnectionCode } from "../herdr/pairing.ts";
import { QrScanner } from "./QrScanner.tsx";

const blank: ProfileInput = { name: "", origin: "", token: "" };

export function ConnectionSettings({
  controller,
  onConnected,
}: {
  controller: HerdrController;
  onConnected(): void;
}) {
  const { colors, scheme, styles } = useStyles();
  const { profiles, profileId, phase, busy } = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
  );
  const [form, setForm] = useState<ProfileInput | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [progress, setProgress] = useState("");
  const [importing, setImporting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [code, setCode] = useState("");
  const [importError, setImportError] = useState("");
  if (phase === "loading") return null;
  const editing = profiles.find((p) => p.id === form?.id);
  const input = form ?? (profiles.length === 0 ? blank : null);
  const begin = (profile: ProfileSummary) => {
    setForm({ ...profile, token: "" });
  };
  const importCode = (value: string) => {
    try {
      const decoded = readConnectionCode(value);
      const existing = profiles.find(
        (p) => p.origin === decoded.origin && p.name === decoded.name,
      );
      setForm({
        ...decoded,
        ...(existing ? { id: existing.id, name: existing.name } : {}),
      });
      setCode("");
      setImportError("");
      setImporting(false);
      setScanning(false);
    } catch (error) {
      setCode(value);
      setImportError((error as Error).message);
      setImporting(true);
      setScanning(false);
    }
  };
  const apply = async (activate: boolean, id?: string) => {
    if (busy) return;
    Keyboard.dismiss();
    setProgress(id ?? "save");
    const signal = new AbortController().signal;
    const ok = id
      ? await controller.switchProfile(id, signal)
      : input && (await controller.saveProfile(input, activate, signal));
    setProgress("");
    if (!ok) return;
    setForm(null);
    setExpandedId(null);
    if (activate) onConnected();
  };
  const remove = (profile: ProfileSummary) => {
    Alert.alert(
      `移除“${profile.name}”？`,
      "只移除本机保存的这套连接和令牌。其他配置和电脑上的会话都会保留。",
      [
        { text: "取消", style: "cancel" },
        {
          text: "移除",
          style: "destructive",
          onPress: async () => {
            if (await controller.removeProfile(profile.id)) {
              setForm(null);
              setExpandedId(null);
            }
          },
        },
      ],
    );
  };
  const action = (
    label: string,
    press: () => void,
    primary = false,
    disabled = false,
  ) => (
    <Pressable
      accessibilityRole="button"
      disabled={busy || disabled}
      onPress={press}
      style={({ pressed }) => [
        styles.button,
        primary && styles.primary,
        (busy || disabled || pressed) && styles.dim,
      ]}
    >
      <Text style={[styles.link, primary && styles.primaryText]}>{label}</Text>
    </Pressable>
  );
  if (scanning)
    return <QrScanner onCode={importCode} onClose={() => setScanning(false)} />;
  if (importing)
    return (
      <View style={styles.group}>
        <Text style={styles.heading}>导入电脑连接码</Text>
        <Text style={styles.hint}>
          粘贴电脑安装完成后显示的完整连接码。地址和令牌会自动填写，你确认后再连接。
        </Text>
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          maxLength={8192}
          autoComplete="off"
          textContentType="none"
          editable={!busy}
          value={code}
          onChangeText={(value) => {
            setCode(value);
            setImportError("");
          }}
          style={styles.input}
          placeholder="粘贴 ccdriver:v1: 开头的连接码"
          placeholderTextColor={colors.muted}
          keyboardAppearance={scheme}
          accessibilityLabel="电脑连接码"
        />
        {!!importError && (
          <Text accessibilityRole="alert" style={styles.hint}>
            {importError}
          </Text>
        )}
        {action("扫描二维码", () => setScanning(true))}
        {action("导入并检查", () => importCode(code), true, !code.trim())}
        {action("取消", () => {
          setCode("");
          setImportError("");
          setImporting(false);
        })}
        {action("手动填写连接", () => {
          setCode("");
          setImportError("");
          setImporting(false);
          setForm(blank);
        })}
      </View>
    );
  if (form === null && profiles.length === 0)
    return (
      <View style={styles.group}>
        <Text style={styles.heading}>连接到你的电脑</Text>
        <Text style={styles.hint}>
          电脑安装完成后会显示二维码或连接码。让手机连接同一个 NetBird
          网络，扫码后确认即可。
        </Text>
        {action("扫描电脑二维码", () => setScanning(true), true)}
        {action("粘贴电脑连接码", () => setImporting(true))}
        {action("手动填写连接", () => setForm(blank))}
      </View>
    );
  if (input) {
    const field = (
      key: "name" | "origin" | "token",
      label: string,
      props: TextInputProps,
    ) => (
      <View style={styles.field}>
        <Text style={styles.label}>{label}</Text>
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          editable={!busy}
          selectionColor={colors.accent}
          keyboardAppearance={scheme}
          accessibilityLabel={label}
          style={styles.input}
          placeholderTextColor={colors.muted}
          value={input[key]}
          onChangeText={(value) =>
            setForm((previous) => ({ ...(previous ?? blank), [key]: value }))
          }
          {...props}
        />
      </View>
    );
    const unchanged =
      editing && input.origin.trim() === editing.origin && !input.token.trim();
    const disabled = !input.origin.trim() || (!editing && !input.token.trim());
    const canSave = !editing || editing.id !== profileId || unchanged;
    return (
      <View style={styles.group}>
        <View style={styles.line}>
          <Text style={styles.heading}>
            {editing ? "编辑配置" : "添加连接"}
          </Text>
          {profiles.length > 0 && action("取消", () => setForm(null))}
        </View>
        {!editing && action("扫描电脑二维码", () => setScanning(true))}
        {!editing && action("粘贴电脑连接码", () => setImporting(true))}
        {field("name", "配置名称", {
          placeholder: "如公司、家里（选填）",
          maxLength: 40,
        })}
        {field("origin", "服务器地址", {
          placeholder: "http://100.x.x.x:8787",
          keyboardType: "url",
        })}
        {field("token", "访问令牌", {
          secureTextEntry: true,
          placeholder: editing
            ? "地址不变时可留空，沿用已保存令牌"
            : "填写这台服务器的令牌",
        })}
        <Text style={styles.hint}>
          令牌保存在本机钥匙串。请先在 NetBird 中连上对应网络，再验证连接。
        </Text>
        {action(
          progress ? "正在处理…" : "保存并连接",
          () => void apply(true),
          true,
          disabled,
        )}
        {canSave &&
          action(
            editing ? "保存修改" : "仅保存，稍后连接",
            () => void apply(false),
            false,
            disabled,
          )}
        {editing && (
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            onPress={() => remove(editing)}
            style={styles.button}
          >
            <Text style={styles.remove}>移除此配置</Text>
          </Pressable>
        )}
      </View>
    );
  }
  return (
    <View style={styles.group}>
      <View style={styles.line}>
        <Text style={styles.heading}>连接配置</Text>
        {action("＋ 添加", () => setImporting(true))}
      </View>
      <View style={styles.list}>
        {profiles.map((profile, index) => {
          const active = profile.id === profileId;
          const expanded = expandedId === profile.id;
          const status = phase === "ready" ? "当前连接" : "当前 · 离线";
          return (
            <View
              key={profile.id}
              style={[styles.row, index > 0 && styles.separator]}
            >
              <View style={styles.line}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    active ? `${profile.name}，${status}` : profile.name
                  }
                  accessibilityHint="查看或收起地址和编辑操作"
                  accessibilityState={{ expanded, disabled: busy }}
                  disabled={busy}
                  onPress={() => setExpandedId(expanded ? null : profile.id)}
                  style={({ pressed }) => [
                    styles.summary,
                    pressed && styles.dim,
                  ]}
                >
                  <Text style={styles.chevron}>{expanded ? "⌄" : "›"}</Text>
                  <Text
                    style={styles.name}
                    numberOfLines={expanded ? undefined : 1}
                  >
                    {profile.name}
                  </Text>
                  {active && <Text style={styles.current}>{status}</Text>}
                </Pressable>
                {!active && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`切换到${profile.name}`}
                    disabled={busy}
                    onPress={() => void apply(true, profile.id)}
                    style={({ pressed }) => [
                      styles.switch,
                      (busy || pressed) && styles.dim,
                    ]}
                  >
                    <Text style={styles.link}>
                      {progress === profile.id ? "连接中…" : "切换"}
                    </Text>
                  </Pressable>
                )}
              </View>
              {expanded && (
                <View style={styles.details}>
                  <Text selectable style={styles.address}>
                    {profile.origin}
                  </Text>
                  <View style={styles.actions}>
                    {action("编辑", () => begin(profile))}
                    {active &&
                      action(
                        progress === profile.id ? "连接中…" : "重新连接",
                        () => void apply(true, profile.id),
                      )}
                  </View>
                </View>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    group: { gap: 12 },
    field: { gap: 6 },
    heading: { color: colors.ink, fontWeight: "600", fontSize: 22 },
    line: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    list: {
      borderColor: colors.line,
      borderWidth: 1,
      borderRadius: 14,
      backgroundColor: colors.panel,
    },
    row: { paddingHorizontal: 12 },
    separator: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.line,
    },
    summary: {
      flex: 1,
      minHeight: 52,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
    },
    chevron: {
      width: 16,
      fontSize: 20,
      color: colors.secondary,
      textAlign: "center",
    },
    switch: {
      minWidth: 44,
      minHeight: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    details: { paddingLeft: 24, paddingBottom: 12, gap: 10 },
    current: { color: colors.accent, fontSize: 13, fontWeight: "600" },
    name: { color: colors.ink, fontWeight: "600", fontSize: 16, flex: 1 },
    address: { color: colors.secondary, fontSize: 14 },
    label: { color: colors.secondary, fontSize: 14 },
    hint: { color: colors.secondary, fontSize: 13, lineHeight: 20 },
    actions: { flexDirection: "row", gap: 8, justifyContent: "flex-end" },
    button: {
      minHeight: 44,
      paddingHorizontal: 14,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.input,
    },
    link: { fontWeight: "600", fontSize: 14, color: colors.accent },
    remove: { color: colors.blocked, fontSize: 14 },
    primary: { backgroundColor: colors.accent },
    primaryText: { color: colors.screen },
    dim: { opacity: 0.5 },
    input: {
      backgroundColor: colors.input,
      minHeight: 48,
      padding: 12,
      borderRadius: 10,
      fontSize: 16,
      color: colors.ink,
    },
  }),
);
