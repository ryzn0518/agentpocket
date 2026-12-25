import { expect, it } from "vitest";
import type { HerdrAgent } from "./contracts.ts";
import {
  boardSections,
  machinesOf,
  machineSections,
  sameNameTerminals,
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

it("distinguishes identically named sessions only within the same machine", () => {
  const agents = [
    agent("t1", "idle"),
    agent("dev/t1", "working"),
    agent("dev/t2", "done"),
    agent("dev/t3", "blocked"),
    { ...agent("dev/t4", "done"), name: "Docs" },
  ];
  expect(sameNameTerminals(agents)).toEqual(
    new Set(["dev/t1", "dev/t2", "dev/t3"]),
  );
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

it("groups by full machine path, keeping attention and pinned order", () => {
  const board = boardSections(
    [
      agent("t1", "done"),
      agent("lab/dev/t1", "idle"),
      agent("lab/dev/t2", "blocked"),
      agent("lab/dev/t3", "idle"),
      agent("dev/t1", "working"),
    ],
    "全部",
    "",
    new Set(["lab/dev/t3"]),
  );
  const groups = machineSections(board, new Set());
  expect(groups.map(({ key }) => key)).toEqual(["lab/dev", "dev", "本机"]);
  expect(groups[0]?.data.map((a) => a.pane_id)).toEqual([
    "lab/dev/t2",
    "lab/dev/t3",
    "lab/dev/t1",
  ]);
  expect(machineSections(board, new Set(["lab/dev"]))[0]).toEqual({
    key: "lab/dev",
    count: 3,
    pending: 1,
    data: [],
  });
  expect(board[0]?.data).toHaveLength(1);
});

it("matches the displayed local machine name in search", () => {
  const agents = [agent("t1", "idle"), agent("dev/t1", "idle")];
  expect(boardSections(agents, "全部", "本机")[0]?.data).toEqual([agents[0]]);
});
