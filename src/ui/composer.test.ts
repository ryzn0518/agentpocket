import { expect, it } from "vitest";
import type { HerdrAgent } from "../herdr/contracts.ts";
import {
  composerAction,
  insertLineBreak,
  suggestedCommands,
} from "./composer.ts";

const agent: HerdrAgent = {
  agent: "claude",
  agent_status: "done",
  pane_id: "remote/t5",
  terminal_id: "id",
  name: null,
  title: null,
};

it("sends attachment-only messages explicitly and never turns them into Enter, commands, or shell input", () => {
  expect(composerAction(agent, false, "", true, true, 1)).toMatchObject({
    enabled: true,
    enter: false,
    label: "发送",
  });
  expect(composerAction(agent, false, "/model", true, true, 1).enabled).toBe(
    false,
  );
  expect(composerAction(agent, true, "文件", true, true, 1).enabled).toBe(
    false,
  );
  expect(
    composerAction({ ...agent, agent: null }, false, "", true, true, 1).enabled,
  ).toBe(false);
  expect(
    composerAction(
      { ...agent, agent_status: "working" },
      false,
      "稍后发送",
      true,
      true,
      1,
    ).enabled,
  ).toBe(false);
  expect(composerAction(agent, false, "", true, false, 1).enabled).toBe(false);
});

it("suggests supported non-model slash commands without replacing arbitrary drafts", () => {
  expect(suggestedCommands(agent, "/m")).toEqual([]);
  expect(suggestedCommands(agent, "/").map((item) => item.command)).toEqual([
    "/status",
    "/help",
  ]);
  for (const text of ["hello /model", "/model\ntext", "/unknown", ""])
    expect(suggestedCommands(agent, text)).toEqual([]);
  expect(suggestedCommands({ ...agent, agent: null }, "/")).toEqual([]);
  expect(composerAction(agent, false, "/model", true, true)).toMatchObject({
    enabled: true,
    command: true,
    label: "执行",
  });
  expect(
    composerAction(
      { ...agent, agent_status: "working" },
      false,
      "/model",
      true,
      true,
    ).enabled,
  ).toBe(false);
});

it("keeps empty message sending disabled and reserves Enter for explicit terminal mode", () => {
  expect(composerAction(agent, false, "", true, true)).toMatchObject({
    enabled: false,
    enter: false,
    label: "发送",
  });
  expect(composerAction(agent, false, "  ", true, true)).toMatchObject({
    enabled: false,
    enter: false,
  });
  expect(composerAction(agent, false, "继续", true, true)).toMatchObject({
    enabled: true,
    enter: false,
    terminal: false,
    label: "发送",
  });
  expect(composerAction(agent, true, "继续", true, true)).toMatchObject({
    enabled: true,
    enter: false,
    terminal: true,
    label: "提交",
  });
});
it("allows deliberate terminal keys during work without sending a draft", () => {
  const running = { ...agent, agent_status: "working" as const };
  expect(composerAction(running, false, "", true, true).enabled).toBe(false);
  expect(composerAction(running, true, "", true, true)).toMatchObject({
    enter: true,
    enabled: true,
  });
  expect(composerAction(running, false, "later", true, true).enabled).toBe(
    false,
  );
  expect(composerAction(running, true, "now", true, true)).toMatchObject({
    terminal: true,
    enabled: true,
  });
});
it("keeps terminal replies distinct and respects gateway support and screen readiness", () => {
  for (const target of [
    { ...agent, agent: null },
    { ...agent, agent_status: "blocked" as const },
  ]) {
    expect(composerAction(target, false, "回复", true, true)).toMatchObject({
      terminal: true,
      enabled: true,
      canSwitch: false,
    });
    expect(composerAction(target, false, "回复", false, true).enabled).toBe(
      false,
    );
  }
  expect(composerAction(agent, false, "", false, true).enabled).toBe(false);
  expect(composerAction(agent, false, "消息", false, true).enabled).toBe(true);
  for (const draft of ["", "消息"])
    expect(composerAction(agent, false, draft, true, false).enabled).toBe(
      false,
    );
});
it("inserts a local newline at the cursor without submitting or splitting emoji", () => {
  expect(insertLineBreak("📱描述", { start: 2, end: 2 })).toEqual({
    text: "📱\n描述",
    cursor: 3,
  });
  expect(insertLineBreak("第一行 内容 第二行", { start: 3, end: 7 })).toEqual({
    text: "第一行\n第二行",
    cursor: 4,
  });
});
