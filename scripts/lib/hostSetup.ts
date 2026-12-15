import type { HostEnvironment } from "./hostConfig.ts";
import { HostDiscovery, freePort } from "./hostDiscovery.ts";
import type { InstallOptions } from "./hostManager.ts";

export async function planSetup(
  environment: HostEnvironment,
  options: InstallOptions & { profile?: string },
  discovery = new HostDiscovery(environment),
  findPort = freePort,
) {
  const network = await discovery.network();
  const profile = await discovery.profile(options.profile, network);
  const previous = (await discovery.profiles()).find(
    (c) => c.profile === profile,
  );
  if (!options.bind && !network)
    throw new Error("请先打开 NetBird 并连接你的网络，然后重新运行安装。");
  if (
    !options.bind &&
    previous?.netbirdProfile &&
    previous.netbirdProfile !== network?.profile
  )
    throw new Error(
      "这套连接属于另一个 NetBird 网络，请先在 NetBird 中切换到对应网络。",
    );
  const bind =
    options.bind ??
    (previous?.bindMode === "manual" ? previous.bind : network!.address);
  const rex = await discovery.rex(
    options.rexBin ?? previous?.rexBin,
    options.rexSocket ?? previous?.rexSocket,
  );
  if (!rex && (options.rexBin || options.rexSocket))
    throw new Error(
      "无法连接指定的 Rex 服务，请检查 --rex-bin 和 --rex-socket。",
    );
  const socket = await discovery.socket(
    options.socket,
    previous?.socket,
    Boolean(rex),
  );
  const tokenFile =
    previous || (!socket && !options.tokenFile)
      ? undefined
      : await discovery.legacyToken(profile, options.tokenFile);
  const port = options.port ?? previous?.port ?? (await findPort(bind));
  return {
    profile,
    previous,
    tokenKind: previous
      ? "沿用已有连接"
      : tokenFile
        ? "导入已有手机令牌"
        : "创建新连接",
    options: {
      bind,
      port,
      socket,
      rexBin: rex?.rexBin ?? previous?.rexBin,
      rexSocket: rex?.rexSocket ?? previous?.rexSocket,
      tokenFile,
      node: options.node ?? environment.node,
      bindMode:
        options.bind || previous?.bindMode === "manual"
          ? ("manual" as const)
          : ("auto" as const),
      netbirdCLI: network?.executable,
      netbirdProfile: network?.profile,
    },
  };
}
