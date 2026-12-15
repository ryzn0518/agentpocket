import { useEffect, useRef, useState } from "react";
import { Image, Pressable, StyleSheet, Text, View } from "react-native";
import { imageDataUri, type SessionImage } from "../herdr/images.ts";
import type { TerminalPalette } from "../appearance.ts";

export function ImageReferenceCard({
  path,
  palette,
  onOpen,
  load,
}: {
  path: string;
  palette: TerminalPalette;
  onOpen(path: string, image?: SessionImage): void;
  load?: (path: string, signal: AbortSignal) => Promise<SessionImage>;
}) {
  const [image, setImage] = useState<SessionImage | null>(null);
  const [loading, setLoading] = useState(Boolean(load));
  const loader = useRef(load);
  loader.current = load;
  useEffect(() => {
    if (!loader.current) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const request = new AbortController();
    void loader
      .current(path, request.signal)
      .then((image) => {
        if (!request.signal.aborted) setImage(image);
      })
      .catch(() => {})
      .finally(() => {
        if (!request.signal.aborted) setLoading(false);
      });
    return () => request.abort();
  }, [path, Boolean(load)]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`查看图片 ${path}`}
      onPress={() => onOpen(path, image ?? undefined)}
      style={({ pressed }) => [
        styles.card,
        pressed && { opacity: 0.7 },
        { borderColor: palette.grid, backgroundColor: palette.heading },
      ]}
    >
      {image ? (
        <Image
          source={{ uri: imageDataUri(image) }}
          resizeMode="contain"
          style={styles.thumbnail}
          onError={() => setImage(null)}
        />
      ) : (
        <View style={styles.icon}>
          <Text style={{ color: palette.muted }}>▧</Text>
        </View>
      )}
      <View style={styles.body}>
        <Text numberOfLines={1} style={{ color: palette.foreground }}>
          {path.split(/[\\/]/).at(-1)}
        </Text>
        <Text style={{ color: palette.muted, fontSize: 11 }}>
          {loading ? "正在加载预览…" : "点击查看大图"}
        </Text>
      </View>
      <Text style={{ color: palette.accent }}>›</Text>
    </Pressable>
  );
}
const styles = StyleSheet.create({
  card: {
    marginHorizontal: 10,
    marginVertical: 4,
    padding: 10,
    minHeight: 64,
    borderWidth: 1,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  body: { flex: 1, gap: 6 },
  thumbnail: { width: 80, height: 64, borderRadius: 6 },
  icon: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
});
