import type { ExpoConfig } from "expo/config";

const config: ExpoConfig = {
  name: "AgentPocket",
  slug: "agentpocket",
  version: "0.1.0",
  icon: "./assets/icon.png",
  orientation: "default",
  userInterfaceStyle: "automatic",
  scheme: "ccdriver-dev",
  updates: { enabled: false },
  ios: {
    bundleIdentifier:
      process.env.AGENTPOCKET_IOS_BUNDLE_ID ?? "com.example.agentpocket.dev",
    buildNumber: "7",
    supportsTablet: true,
    infoPlist: {
      NSLocalNetworkUsageDescription:
        "通过 NetBird 连接你的 Herdr 和 Rex 终端。",
      NSPhotoLibraryAddUsageDescription: "将会话图片保存到你的相册。",
      NSAppTransportSecurity: { NSAllowsArbitraryLoads: true },
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package:
      process.env.AGENTPOCKET_ANDROID_PACKAGE ?? "com.example.agentpocket.dev",
  },
  plugins: [
    [
      "expo-build-properties",
      {
        ios: { deploymentTarget: "18.0", usePrecompiledModules: false },
        android: { usesCleartextTraffic: true },
      },
    ],
    ["expo-secure-store", { configureAndroidBackup: true }],
    [
      "expo-image-picker",
      {
        photosPermission: "选择照片作为当前会话的附件。",
        cameraPermission: "拍摄照片并添加到当前会话。",
        microphonePermission: false,
      },
    ],
    [
      "expo-camera",
      {
        cameraPermission: "扫描电脑上的 AgentPocket 连接二维码。",
        microphonePermission: false,
      },
    ],
  ],
};
export default config;
