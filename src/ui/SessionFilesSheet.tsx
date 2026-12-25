import { useEffect, useRef, useState } from "react";
import {
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { HerdrController } from "../herdr/controller.ts";
import type { SessionFile, SessionFiles } from "../herdr/files.ts";
import {
  imageAtPath,
  imageDataUri,
  isImagePath,
  type SessionImage,
} from "../herdr/images.ts";
import { shareSessionImage } from "../native/sessionFiles.ts";
import { themedStyles } from "./AppTheme.tsx";
import { BackSwipeArea } from "./BackSwipeArea.tsx";

function ImageModal({
  onClose,
  children,
}: {
  onClose(): void;
  children: React.ReactNode;
}) {
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaProvider>{children}</SafeAreaProvider>
    </Modal>
  );
}

export function SessionFilesSheet({
  controller,
  onClose,
  initialPath,
  initialImage,
}: {
  controller: HerdrController;
  onClose(): void;
  initialPath?: string;
  initialImage?: SessionImage;
}) {
  const { styles } = useStyles();
  const [listing, setListing] = useState<SessionFiles | null>(null);
  const [image, setImage] = useState<SessionImage | null>(initialImage ?? null);
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedImage, setFailedImage] = useState(false);
  const [decoded, setDecoded] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [fromList, setFromList] = useState(false);
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const sharingLock = useRef(false);
  const retryFile = useRef<SessionFile | undefined>(initialImage?.file);
  const { width, height } = useWindowDimensions();
  const load = async (file?: SessionFile, autoPath?: string) => {
    if (sharingLock.current) return;
    request.current?.abort();
    const cancellation = new AbortController();
    request.current = cancellation;
    const version = ++generation.current;
    const current = () =>
      version === generation.current && !cancellation.signal.aborted;
    retryFile.current = file;
    setBusy(true);
    if (!file) setFromList(false);
    setError(null);
    setImage(null);
    setFailedImage(false);
    setDecoded(false);
    setZoom(1);
    try {
      if (file) {
        const result = await controller.readImage(file.id, cancellation.signal);
        if (current()) setImage(result);
      } else {
        const result = await controller.listFiles(cancellation.signal);
        if (current()) {
          setListing(result);
          if (autoPath) {
            const match = imageAtPath(result, autoPath);
            if (match) {
              void load(match);
              return;
            }
            setError("图片引用已变化，请从列表选择或刷新。");
          }
        }
      }
    } catch (failure) {
      if (current())
        setError(
          failure instanceof Error ? failure.message : "图片读取失败，请重试。",
        );
    } finally {
      if (current()) setBusy(false);
    }
  };
  useEffect(() => {
    if (!initialImage) void load(undefined, initialPath);
    return () => {
      generation.current++;
      request.current?.abort();
    };
  }, [controller, initialPath, initialImage]);
  const share = async () => {
    if (!image || sharingLock.current || failedImage || !decoded) return;
    sharingLock.current = true;
    setSharing(true);
    setError(null);
    const version = generation.current;
    try {
      await shareSessionImage(image);
    } catch (failure) {
      if (version === generation.current)
        setError(
          failure instanceof Error ? failure.message : "保存失败，请重试。",
        );
    } finally {
      sharingLock.current = false;
      if (version === generation.current) setSharing(false);
    }
  };
  const action = (label: string, onPress: () => void, disabled = false) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.action, disabled && styles.disabled]}
    >
      <Text style={styles.link}>{label}</Text>
    </Pressable>
  );
  const scale = image
    ? Math.min(
        (width - 24) / image.width,
        Math.max(100, height - 290) / image.height,
        1,
      )
    : 1;
  const picture = image && (
    <Image
      accessibilityLabel={image.file.name}
      source={{ uri: imageDataUri(image) }}
      resizeMode="contain"
      style={{
        width: image.width * scale * (Platform.OS === "ios" ? 1 : zoom),
        height: image.height * scale * (Platform.OS === "ios" ? 1 : zoom),
      }}
      onError={() => {
        setFailedImage(true);
        setError("图片无法解码，请检查格式或重新读取。");
      }}
      onLoad={() => setDecoded(true)}
    />
  );
  const files = listing?.files.filter((f) => isImagePath(f.path)) ?? [];
  const showList = () => {
    setFromList(false);
    setZoom(1);
    if (!listing) void load();
    else {
      request.current?.abort();
      setBusy(false);
      setImage(null);
      setError(null);
    }
  };
  const goBack = () => {
    if (sharingLock.current) return;
    if (fromList && (image || busy)) showList();
    else onClose();
  };
  return (
    <ImageModal onClose={goBack}>
      <BackSwipeArea
        style={styles.page}
        onBack={sharing || zoom > 1 ? undefined : goBack}
      >
        <View style={styles.heading}>
          {image
            ? action("‹ 图片列表", showList, sharing)
            : action("刷新", () => void load(), busy)}
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            style={styles.title}
          >
            {image ? image.file.name : "会话图片"}
          </Text>
          {action("完成", onClose, sharing)}
        </View>
        {error && (
          <View style={styles.errorRow}>
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.detail, { flex: 1 }]}
            >
              {error}
            </Text>
            {action(
              "重试",
              () =>
                image && !failedImage
                  ? void share()
                  : void load(retryFile.current),
              sharing,
            )}
          </View>
        )}
        {busy ? (
          <View style={styles.empty}>
            <Text accessibilityLiveRegion="polite" style={styles.detail}>
              正在读取图片…
            </Text>
            {action("取消", goBack)}
          </View>
        ) : image ? (
          <>
            <Text style={styles.notice}>
              {image.width} × {image.height} · {(image.bytes / 1024).toFixed(0)}{" "}
              KB ·{" "}
              {Platform.OS === "ios"
                ? "双指缩放查看细节"
                : "使用缩放按钮查看细节"}
            </Text>
            {Platform.OS === "ios" ? (
              <ScrollView
                style={styles.canvas}
                minimumZoomScale={1}
                maximumZoomScale={5}
                onScroll={({ nativeEvent }) =>
                  setZoom(nativeEvent.zoomScale ?? 1)
                }
                centerContent
                contentContainerStyle={styles.center}
              >
                {picture}
              </ScrollView>
            ) : (
              <ScrollView horizontal style={styles.canvas}>
                <ScrollView contentContainerStyle={styles.center}>
                  {picture}
                </ScrollView>
              </ScrollView>
            )}
            <View style={styles.footer}>
              {Platform.OS !== "ios" &&
                action(`${zoom}× 缩放`, () =>
                  setZoom(zoom === 3 ? 1 : zoom + 1),
                )}
              {action(
                sharing ? "正在打开…" : "保存 / 分享图片",
                () => void share(),
                sharing || failedImage || !decoded,
              )}
            </View>
          </>
        ) : (
          <ScrollView contentContainerStyle={styles.list}>
            <Text style={styles.notice}>
              展示输出中提到的图片，点击查看大图。支持
              PNG、JPEG、GIF、WebP，每张不超过 8 MB。
            </Text>
            {files.map((file) => (
              <Pressable
                key={file.id}
                accessibilityRole="button"
                accessibilityLabel={`查看图片 ${file.name}`}
                onPress={() => {
                  setFromList(true);
                  void load(file);
                }}
                style={({ pressed }) => [
                  styles.file,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.icon}>
                  <Text style={styles.link}>▧</Text>
                </View>
                <View style={styles.body}>
                  <Text style={styles.name}>{file.name}</Text>
                  <Text numberOfLines={2} style={styles.detail}>
                    {file.path}
                  </Text>
                </View>
                <Text style={styles.link}>查看 ›</Text>
              </Pressable>
            ))}
            {listing && !files.length && (
              <Text style={styles.detail}>
                暂未找到图片。让 Agent 在输出中给出图片路径后刷新。
              </Text>
            )}
          </ScrollView>
        )}
      </BackSwipeArea>
    </ImageModal>
  );
}
const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.sessionField },
    heading: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      backgroundColor: colors.sessionBar,
      paddingHorizontal: 8,
    },
    title: {
      flex: 1,
      color: colors.sessionText,
      fontSize: 16,
      textAlign: "center",
      fontWeight: "600",
    },
    action: {
      minHeight: 48,
      minWidth: 52,
      justifyContent: "center",
      alignItems: "center",
      paddingHorizontal: 8,
    },
    link: { color: colors.sessionAccent, fontSize: 14, fontWeight: "600" },
    notice: {
      color: colors.sessionMeta,
      fontSize: 12,
      lineHeight: 18,
      padding: 14,
    },
    errorRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 14,
      backgroundColor: colors.sessionDock,
    },
    empty: { flex: 1, alignItems: "center", justifyContent: "center" },
    list: { padding: 16, gap: 10 },
    file: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      padding: 12,
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.sessionLine,
    },
    icon: {
      width: 48,
      height: 48,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 8,
      backgroundColor: colors.sessionDock,
    },
    body: { flex: 1, gap: 6 },
    name: { color: colors.sessionText, fontSize: 15, fontWeight: "600" },
    detail: { color: colors.sessionMeta, fontSize: 12, lineHeight: 18 },
    canvas: { flex: 1, backgroundColor: "#101114" },
    center: { flexGrow: 1, justifyContent: "center", alignItems: "center" },
    footer: {
      flexDirection: "row",
      justifyContent: "center",
      backgroundColor: colors.sessionDock,
    },
    disabled: { opacity: 0.45 },
    pressed: { opacity: 0.65 },
  }),
);
