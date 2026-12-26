import { SwipeModal } from "./BackSwipeArea.tsx";
import { sessionCapabilities } from "../herdr/presentation.ts";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Alert,
  AppState,
  Image,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import {
  AttachmentDrafts,
  attachmentIsReady,
  type AttachmentDraft,
} from "../herdr/attachmentDrafts.ts";
import type { HerdrController } from "../herdr/controller.ts";
import { previewAttachment } from "../native/attachments.ts";
import { themedStyles } from "./AppTheme.tsx";

type PickerSource = "files" | "photos" | "camera";

export function useAttachments(
  store: AttachmentDrafts,
  draftKey: string,
  controller: HerdrController,
  enabled: boolean,
) {
  const state = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const connection = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
  );
  const files = state.drafts[draftKey] ?? [];
  const [pickerOpen, setPickerOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [foreground, setForeground] = useState(
    AppState.currentState === "active",
  );
  const [clock, setClock] = useState(Date.now());
  const supported = Boolean(
    sessionCapabilities(connection).includes("terminal-attachments-v1"),
  );
  const canUpload =
    supported &&
    connection.phase === "ready" &&
    !connection.pending &&
    foreground;
  useEffect(() => {
    const listener = AppState.addEventListener("change", (next) => {
      setForeground(next === "active");
      if (next !== "active") store.cancelUploads(draftKey);
    });
    return () => listener.remove();
  }, [store, draftKey]);
  useEffect(() => {
    if (!canUpload) return;
    for (const file of files) {
      if (
        file.status === "ready" ||
        (file.status === "uploaded" &&
          !attachmentIsReady(file, connection.snapshot?.gateway_id))
      )
        void store.upload(draftKey, file.id, (source, signal, progress) =>
          controller.uploadAttachment(source, signal, progress),
        );
    }
    const expiry = Math.min(
      ...files
        .filter((f) => f.status === "uploaded")
        .map((f) => (f.uploadedAt ?? 0) + 20 * 60_000),
    );
    if (!Number.isFinite(expiry)) return;
    const timer = setTimeout(
      () => setClock(Date.now()),
      Math.max(100, expiry - Date.now() + 20),
    );
    return () => clearTimeout(timer);
  }, [
    store,
    controller,
    draftKey,
    files,
    canUpload,
    connection.snapshot?.gateway_id,
    clock,
  ]);
  useEffect(() => {
    setPickerOpen(false);
    return () => store.cancelUploads(draftKey);
  }, [store, draftKey]);
  const pick = async (source: PickerSource) => {
    if (picking) return;
    setPicking(true);
    try {
      if (source === "files") {
        const result = await DocumentPicker.getDocumentAsync({
          multiple: true,
          copyToCacheDirectory: true,
          type: ["image/png", "image/jpeg", "image/gif", "image/webp"],
        });
        if (!result.canceled)
          await store.add(
            draftKey,
            result.assets.map((file) => ({
              uri: file.uri,
              name: file.name,
              mime: file.mimeType ?? "application/octet-stream",
            })),
          );
      } else {
        if (
          source === "camera" &&
          !(await ImagePicker.requestCameraPermissionsAsync()).granted
        ) {
          Alert.alert(
            "需要相机权限",
            "请在系统设置中允许 AgentPocket 使用相机。",
          );
          return;
        }
        const options: ImagePicker.ImagePickerOptions = {
          mediaTypes: ["images"],
          quality: 0.85,
          allowsEditing: false,
          preferredAssetRepresentationMode:
            ImagePicker.UIImagePickerPreferredAssetRepresentationMode
              .Compatible,
        };
        const result =
          source === "camera"
            ? await ImagePicker.launchCameraAsync(options)
            : await ImagePicker.launchImageLibraryAsync({
                ...options,
                allowsMultipleSelection: true,
                selectionLimit: 4,
              });
        if (!result.canceled)
          await store.add(
            draftKey,
            result.assets.map((file) => ({
              uri: file.uri,
              name: file.fileName ?? file.uri.split("/").at(-1) ?? "photo.jpg",
              mime: file.mimeType ?? "image/jpeg",
            })),
          );
      }
    } catch {
      Alert.alert("无法选择附件", "请确认文件已下载到设备，并重新选择。");
    } finally {
      setPicking(false);
    }
  };
  const uploaded =
    files.length > 0 &&
    files.every((file) =>
      attachmentIsReady(file, connection.snapshot?.gateway_id),
    );
  return {
    count: files.length,
    ready: uploaded,
    onAdd: () => {
      Keyboard.dismiss();
      setPickerOpen(true);
    },
    enabled: enabled && state.ready && !picking,
    content: (
      <AttachmentTray
        key={draftKey}
        files={files}
        error={state.error}
        gatewayID={connection.snapshot?.gateway_id}
        pickerOpen={pickerOpen}
        canUpload={canUpload}
        supported={supported}
        onClose={() => setPickerOpen(false)}
        onPick={(source) => void pick(source)}
        onRemove={(id) => store.remove(draftKey, id)}
        onCancel={(id) => store.cancel(draftKey, id)}
        onUpload={(id) =>
          void store.upload(draftKey, id, (file, signal, progress) =>
            controller.uploadAttachment(file, signal, progress),
          )
        }
      />
    ),
    ids: uploaded ? files.map((file) => file.receipt!.upload_id) : [],
    localIDs: files.map((file) => file.id),
  };
}

function AttachmentTray({
  files,
  error,
  gatewayID,
  canUpload,
  supported,
  pickerOpen,
  onClose,
  onPick,
  onRemove,
  onCancel,
  onUpload,
}: {
  files: readonly AttachmentDraft[];
  error: string | null;
  gatewayID?: string;
  canUpload: boolean;
  supported: boolean;
  pickerOpen: boolean;
  onClose(): void;
  onPick(source: PickerSource): void;
  onRemove(id: string): void;
  onCancel(id: string): void;
  onUpload(id: string): void;
}) {
  const { styles } = useStyles();
  const pendingSource = useRef<PickerSource | null>(null);
  const choose = (source: PickerSource) => {
    if (pendingSource.current) return;
    // UIKit cannot present another controller during the sheet dismissal.
    // Android does not emit Modal.onDismiss.
    if (Platform.OS === "ios") pendingSource.current = source;
    onClose();
    if (Platform.OS !== "ios") onPick(source);
  };
  return (
    <>
      {!!files.length && (
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.files}
          style={styles.scroll}
        >
          {files.map((file) => {
            const uploaded = attachmentIsReady(file, gatewayID);
            const uploading = file.status === "uploading";
            return (
              <View key={file.id} style={styles.file}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`预览 ${file.name}`}
                  onPress={() => {
                    Keyboard.dismiss();
                    void previewAttachment(file.uri).catch(() =>
                      Alert.alert(
                        "暂时无法预览",
                        "可以上传后交给 Agent 读取。",
                      ),
                    );
                  }}
                  style={styles.preview}
                >
                  {file.mime.startsWith("image/") ? (
                    <Image
                      source={{ uri: file.uri }}
                      style={styles.thumbnail}
                      accessibilityLabel={file.name}
                    />
                  ) : (
                    <Text style={styles.fileIcon}>文档</Text>
                  )}
                  <View style={styles.body}>
                    <Text numberOfLines={1} style={styles.name}>
                      {file.name}
                    </Text>
                    <Text style={styles.meta}>
                      {file.size < 1024 * 1024
                        ? `${Math.ceil(file.size / 1024)} KB`
                        : `${(file.size / 1024 / 1024).toFixed(1)} MB`}{" "}
                      ·{" "}
                      {uploaded
                        ? "已送达"
                        : uploading
                          ? file.received === file.size
                            ? "正在送达会话…"
                            : `${Math.floor((file.received / Math.max(1, file.size)) * 100)}%`
                          : file.status === "error"
                            ? "上传失败"
                            : file.status === "paused"
                              ? "已暂停"
                              : "准备上传"}
                    </Text>
                  </View>
                </Pressable>
                <View style={styles.actions}>
                  {!uploaded && (
                    <Pressable
                      accessibilityRole="button"
                      disabled={!canUpload && !uploading}
                      onPress={() =>
                        uploading ? onCancel(file.id) : onUpload(file.id)
                      }
                      style={styles.action}
                    >
                      <Text
                        style={[
                          styles.link,
                          !canUpload && !uploading && styles.disabled,
                        ]}
                      >
                        {uploading
                          ? "暂停"
                          : file.status === "error"
                            ? "重试"
                            : file.status === "paused"
                              ? "继续"
                              : "上传"}
                      </Text>
                    </Pressable>
                  )}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`移除 ${file.name}`}
                    onPress={() => onRemove(file.id)}
                    style={styles.action}
                  >
                    <Text style={styles.meta}>移除</Text>
                  </Pressable>
                </View>
                {uploading && (
                  <View
                    accessibilityRole="progressbar"
                    accessibilityValue={{
                      min: 0,
                      max: file.size,
                      now: file.received,
                    }}
                    style={styles.track}
                  >
                    <View
                      style={[
                        styles.progress,
                        {
                          width: `${(file.received / Math.max(1, file.size)) * 100}%`,
                        },
                      ]}
                    />
                  </View>
                )}
                {!!file.error && (
                  <Text numberOfLines={2} style={styles.error}>
                    {file.error}
                  </Text>
                )}
              </View>
            );
          })}
        </ScrollView>
      )}
      {!!files.length && (
        <Text style={styles.notice}>
          {supported
            ? "图片自动上传，准备好后由你点击发送。"
            : "当前连接不支持附件上传，请更新电脑端服务后重连。"}
        </Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
      <SwipeModal
        transparent
        visible={pickerOpen}
        animationType="slide"
        onRequestClose={onClose}
        onDismiss={() => {
          const source = pendingSource.current;
          pendingSource.current = null;
          if (source) onPick(source);
        }}
      >
        <SafeAreaProvider style={styles.overlay}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="关闭添加图片"
            onPress={onClose}
            style={StyleSheet.absoluteFill}
          />
          <SafeAreaView
            edges={["bottom"]}
            style={styles.sheet}
            accessibilityViewIsModal
          >
            <Text style={styles.heading}>添加图片</Text>
            <Text style={styles.meta}>
              每条消息最多 4 个，单个文件不超过 8 MB
            </Text>
            {(
              [
                ["photos", "从相册选择"],
                ["camera", "拍摄照片"],
                ["files", "从文件中选图"],
              ] as const
            ).map(([source, label]) => (
              <Pressable
                key={source}
                accessibilityRole="button"
                onPress={() => choose(source)}
                style={styles.pickerRow}
              >
                <Text style={styles.name}>{label}</Text>
                <Text style={styles.link}>›</Text>
              </Pressable>
            ))}
            <Pressable
              accessibilityRole="button"
              onPress={onClose}
              style={styles.pickerRow}
            >
              <Text style={styles.link}>取消</Text>
            </Pressable>
          </SafeAreaView>
        </SafeAreaProvider>
      </SwipeModal>
    </>
  );
}
const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    scroll: { flexGrow: 0 },
    files: { gap: 8, paddingVertical: 4 },
    file: {
      width: 280,
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      borderRadius: 10,
      padding: 6,
      backgroundColor: colors.sessionField,
      gap: 6,
    },
    preview: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: 44,
    },
    thumbnail: { width: 44, height: 44, borderRadius: 6 },
    fileIcon: { color: colors.sessionAccent, fontSize: 12 },
    body: { flex: 1, gap: 3 },
    name: {
      color: colors.sessionText,
      fontSize: 14,
      lineHeight: 20,
      fontWeight: "500",
    },
    meta: { color: colors.sessionMeta, fontSize: 12, lineHeight: 18 },
    notice: {
      color: colors.sessionMeta,
      fontSize: 11,
      lineHeight: 16,
      paddingHorizontal: 4,
    },
    actions: { flexDirection: "row", justifyContent: "space-between" },
    action: {
      minWidth: 44,
      minHeight: 44,
      justifyContent: "center",
      alignItems: "center",
    },
    link: { color: colors.sessionAccent, fontSize: 13, fontWeight: "600" },
    error: {
      width: "100%",
      color: colors.blocked,
      fontSize: 12,
      lineHeight: 18,
    },
    disabled: { opacity: 0.45 },
    track: {
      width: "100%",
      height: 3,
      borderRadius: 2,
      backgroundColor: colors.sessionLine,
    },
    progress: {
      height: 3,
      borderRadius: 2,
      backgroundColor: colors.sessionAccent,
    },
    overlay: {
      flex: 1,
      justifyContent: "flex-end",
      backgroundColor: "#00000077",
    },
    sheet: {
      padding: 20,
      gap: 8,
      backgroundColor: colors.sessionDock,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
    },
    heading: { color: colors.sessionText, fontSize: 20, fontWeight: "600" },
    pickerRow: {
      minHeight: 52,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
    },
  }),
);
