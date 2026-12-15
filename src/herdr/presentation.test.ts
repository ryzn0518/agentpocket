import { expect, it } from "vitest";
import type { HerdrAgent } from "./contracts.ts";
import {
  boardSections,
  machinesOf,
  sessionCapabilities,
} from "./presentation.ts";
import { parseAnsi } from "../vendor/collie/ansi.ts";

function agent(pane: string, status: HerdrAgent["agent_status"]): HerdrAgent {
  return {
    pane_id: pane,
    terminal_id: pane,
    agent: "codex",
    name: null,
    title: "开发会话",
    agent_status: status,
  };
}

it("keeps local and hc machine terminals distinct and sorts by attention", () => {
  const agents = [
    agent("t1", "idle"),
    agent("server/t1", "working"),
    agent("other/t1", "blocked"),
  ];
  expect(
    boardSections(agents, "全部", "").flatMap((section) =>
      section.data.map((item) => item.pane_id),
    ),
  ).toEqual(["other/t1", "server/t1", "t1"]);
  expect(
    boardSections(agents, "server", "codex").flatMap((section) =>
      section.data.map((item) => item.pane_id),
    ),
  ).toEqual(["server/t1"]);
  expect(
    boardSections(agents, "全部", "other/").flatMap((section) =>
      section.data.map((item) => item.pane_id),
    ),
  ).toEqual(["other/t1"]);
  expect(
    boardSections(
      [agent("t1", "idle"), agent("remote/t1", "idle")],
      "全部",
      "",
      new Set(["remote/t1"]),
    )[0]?.data.map((item) => item.pane_id),
  ).toEqual(["remote/t1", "t1"]);
});

it("keeps unreachable and empty machines even when they have no terminals", () => {
  expect(
    machinesOf({
      protocol: "t3-herdr-v1",
      gateway_id: "g",
      agents: [agent("t1", "idle")],
      machines: [
        { name: "offline", state: "unreachable", why: "disconnected" },
        { name: "empty", state: "connected", why: null },
      ],
    }),
  ).toEqual([
    { name: "offline", state: "unreachable", why: "disconnected" },
    { name: "empty", state: "connected", why: null },
    { name: "本机", state: "connected", why: null },
  ]);
});

it("renders CRLF screen snapshots without losing lines and strips terminal controls", () => {
  const parsed = parseAnsi(
    "\x1b]0;private title\x07\x1b[31m中文内容\x1b[0m\r\n下一行\r\n",
  );
  expect(parsed.map((segment) => segment.text).join("")).toBe(
    "中文内容\n下一行\n",
  );
  expect(parsed[0]?.fg).toBe("var(--ansi-1)");
  expect(
    parseAnsi("进度 1%\r进度 100%")
      .map((segment) => segment.text)
      .join(""),
  ).toBe("进度 100%");
});

it("searches by backend and isolates features without breaking older gateways", () => {
  const core = { ...agent("remote/t1", "idle"), backend: "herdr" as const };
  const rex = {
    ...agent("block:1", "idle"),
    backend: "rex" as const,
    capabilities: ["terminal-input-v1"],
  };
  const snapshot = {
    protocol: "t3-herdr-v1" as const,
    gateway_id: "shared",
    agents: [core, rex],
    capabilities: ["terminal-input-v1", "terminal-images-v1"],
  };
  expect(boardSections(snapshot.agents, "全部", "REX")[0]?.data).toEqual([rex]);
  expect(sessionCapabilities({ selected: rex, snapshot })).toEqual(
    rex.capabilities,
  );
  expect(sessionCapabilities({ selected: core, snapshot })).toEqual(
    snapshot.capabilities,
  );
  expect(
    sessionCapabilities({ selected: agent("t1", "idle"), snapshot }),
  ).toEqual(snapshot.capabilities);
});
