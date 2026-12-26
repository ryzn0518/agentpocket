import { expect, it } from "vitest";
import { connectionCode, readConnectionCode } from "./pairing.ts";

it("imports a connection in one paste without changing credentials or losing Unicode names", () => {
  const input = {
    name: "我的电脑",
    origin: "http://100.80.10.20:8787",
    token: "synthetic-pairing-fixture-not-a-secret",
  };
  expect(readConnectionCode(` \n${connectionCode(input)}\n`)).toEqual(input);
});
it("rejects malformed, public HTTP and oversized codes without leaking credentials in errors", () => {
  const token = "synthetic-pairing-fixture-not-a-secret";
  for (const input of [
    "ccdriver:v1:%xx",
    "ccdriver:v1:" +
      encodeURIComponent(
        JSON.stringify({
          name: "test",
          origin: "http://public.example",
          token,
        }),
      ),
    "ccdriver:v1:" + "a".repeat(8192),
  ]) {
    try {
      readConnectionCode(input);
      throw new Error("unexpected success");
    } catch (error) {
      expect((error as Error).message).toBe(
        "连接码无效，请从电脑重新复制完整连接码。",
      );
      expect((error as Error).message).not.toContain(token);
    }
  }
});
