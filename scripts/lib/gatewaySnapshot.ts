import type { HerdrAgent, HerdrSnapshot } from "../../src/herdr/contracts.ts";
import { GatewayError } from "./gatewayError.ts";
import type { RexBackend } from "./rexBackend.ts";

type CoreSnapshot = Pick<HerdrSnapshot, "agents" | "machines"> & {
  capabilities: string[];
};
const rexCapabilities = ["rex-v1", "terminal-input-v1", "terminal-history-v1"];

// A hung peer cannot use up the phone's entire 15 second request deadline.
// Share ongoing reads so a slow CLI never starts another full scan per poll.
function bounded<T>(load: () => Promise<T>) {
  let pending: Promise<T> | undefined;
  return async () => {
    pending ??= load().finally(() => {
      pending = undefined;
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        pending,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new GatewayError(504, "终端服务响应超时。")),
            3500,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  };
}

export function gatewaySnapshot(
  core: (() => Promise<CoreSnapshot>) | undefined,
  rex?: RexBackend,
) {
  if (!rex) {
    if (!core) throw new Error("请至少配置一个终端服务。");
    return core;
  }
  const readRex = async () => ({
    capabilities: rexCapabilities,
    agents: (await rex.snapshot()).agents.map(
      (agent): HerdrAgent => ({
        ...agent,
        backend: "rex",
        capabilities: rexCapabilities,
      }),
    ),
  });
  if (!core) return readRex;
  const herdrList = bounded(core);
  const rexList = bounded(readRex);
  return async () => {
    const [herdrResult, rexResult] = await Promise.allSettled([
      herdrList(),
      rexList(),
    ]);
    const herdr =
      herdrResult.status === "fulfilled" ? herdrResult.value : undefined;
    const rexData =
      rexResult.status === "fulfilled" ? rexResult.value : undefined;
    if (!herdr && !rexData)
      throw new GatewayError(
        502,
        "Herdr 和 Rex 均不可用，请检查电脑上的服务。",
      );
    return {
      capabilities: herdr ? [...herdr.capabilities, "rex-v1"] : rexCapabilities,
      offline_backends: !herdr ? ["Herdr"] : !rexData ? ["Rex"] : [],
      machines: herdr?.machines ?? [],
      agents: [
        ...(herdr?.agents ?? []).map((agent) => ({
          ...agent,
          backend: "herdr",
        })),
        ...(rexData?.agents ?? []),
      ],
    };
  };
}
