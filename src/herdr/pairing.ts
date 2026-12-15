import { normalizeHerdrOrigin } from "./client.ts";
import type { ProfileInput } from "./profiles.ts";

const prefix = "ccdriver:v1:";
export function readConnectionCode(input: string): ProfileInput {
  try {
    const code = input.trim();
    if (code.length > 8192 || !code.startsWith(prefix)) throw new Error();
    const value = JSON.parse(decodeURIComponent(code.slice(prefix.length)));
    if (
      typeof value.name !== "string" ||
      value.name.length > 40 ||
      typeof value.origin !== "string" ||
      typeof value.token !== "string" ||
      value.token.length < 32 ||
      value.token.length > 512 ||
      /[\r\n\x00]/.test(value.token)
    )
      throw new Error();
    return {
      name: value.name,
      origin: normalizeHerdrOrigin(value.origin),
      token: value.token,
    };
  } catch {
    throw new Error("连接码无效，请从电脑重新复制完整连接码。");
  }
}
export function connectionCode(input: {
  name: string;
  origin: string;
  token: string;
}) {
  const code = prefix + encodeURIComponent(JSON.stringify(input));
  readConnectionCode(code);
  return code;
}
