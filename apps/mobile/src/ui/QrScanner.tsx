import { useRef } from "react";
import { CameraView, useCameraPermissions } from "expo-camera";
import {
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { BackSwipeArea } from "./BackSwipeArea.tsx";
import { themedStyles } from "./AppTheme.tsx";

export function QrScanner({
  onCode,
  onClose,
}: {
  onCode(code: string): void;
  onClose(): void;
}) {
  const { colors, styles } = useStyles();
  const [permission, requestPermission] = useCameraPermissions();
  const scanned = useRef(false);
  const permissionText = permission?.canAskAgain
    ? "需要相机权限才能读取电脑上的连接二维码。"
    : "相机权限已关闭，请在系统设置中允许 AgentPocket 使用相机。";
  return (
    <Modal animationType="slide" onRequestClose={onClose} transparent visible>
      <BackSwipeArea
        onBack={onClose}
        edges={["top", "bottom"]}
        style={styles.overlay}
      >
        <View style={styles.sheet}>
          <View style={styles.heading}>
            <Text style={styles.title}>扫描电脑二维码</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="取消扫描"
              onPress={onClose}
              style={styles.close}
            >
              <Text style={styles.link}>取消</Text>
            </Pressable>
          </View>
          <Text style={styles.hint}>
            在电脑上打开 AgentPocket 的「手机配对」，或运行 agentpocket-hub
            pair，然后扫描二维码。
          </Text>
          {permission?.granted ? (
            <View style={styles.cameraFrame}>
              <CameraView
                accessibilityLabel="连接二维码取景器"
                barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                onBarcodeScanned={({ data }) => {
                  if (scanned.current) return;
                  scanned.current = true;
                  onCode(data);
                }}
                facing="back"
                style={styles.camera}
              >
                <View pointerEvents="none" style={styles.guide}>
                  <View style={styles.corner} />
                </View>
              </CameraView>
            </View>
          ) : (
            <View style={styles.permission}>
              <Text style={styles.permissionTitle}>允许使用相机</Text>
              <Text style={styles.hint}>
                {permission ? permissionText : "正在检查相机权限…"}
              </Text>
              {permission?.canAskAgain && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void requestPermission()}
                  style={styles.button}
                >
                  <Text style={styles.buttonText}>允许使用相机</Text>
                </Pressable>
              )}
              {permission && !permission.canAskAgain && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void Linking.openSettings()}
                  style={styles.button}
                >
                  <Text style={styles.buttonText}>打开系统设置</Text>
                </Pressable>
              )}
            </View>
          )}
          <Text style={styles.footnote}>
            二维码只包含现有连接配置。扫描后仍需确认并保存，令牌会继续保存在设备钥匙串。
          </Text>
        </View>
      </BackSwipeArea>
    </Modal>
  );
}

const useStyles = themedStyles((colors) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: "center",
      padding: 16,
      backgroundColor: "rgba(0,0,0,0.45)",
    },
    sheet: {
      width: "100%",
      maxWidth: 520,
      alignSelf: "center",
      gap: 14,
      padding: 20,
      borderRadius: 22,
      backgroundColor: colors.screen,
    },
    heading: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 10,
    },
    title: { color: colors.ink, fontWeight: "600", fontSize: 22 },
    close: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
    link: { color: colors.accent, fontWeight: "600", fontSize: 14 },
    hint: { color: colors.secondary, fontSize: 13, lineHeight: 20 },
    cameraFrame: {
      overflow: "hidden",
      aspectRatio: 1,
      maxWidth: 420,
      width: "100%",
      alignSelf: "center",
      borderRadius: 18,
      backgroundColor: "#111",
    },
    camera: { flex: 1 },
    guide: { flex: 1, alignItems: "center", justifyContent: "center" },
    corner: {
      width: "68%",
      aspectRatio: 1,
      borderWidth: 2,
      borderColor: "#fff",
      borderRadius: 18,
    },
    permission: {
      gap: 10,
      padding: 20,
      borderRadius: 14,
      backgroundColor: colors.panel,
    },
    permissionTitle: { color: colors.ink, fontWeight: "600", fontSize: 17 },
    button: {
      minHeight: 46,
      paddingHorizontal: 14,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.accent,
    },
    buttonText: { color: colors.screen, fontWeight: "600", fontSize: 14 },
    footnote: { color: colors.secondary, fontSize: 12, lineHeight: 18 },
  }),
);
