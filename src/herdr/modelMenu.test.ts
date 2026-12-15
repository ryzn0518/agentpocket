import { expect, it } from "vitest";
import { readModelMenu } from "./modelMenu.ts";

// Constructed protocol examples, not private user screen captures.
const codex = `Select Model and Reasoning Effort

› 1. gpt-example (current)
  2. gpt-example-mini
     A smaller model

Press enter to select reasoning effort, or esc to exit.`;
const claude = `Select model

❯ 1. Default
  2. Sonnet Example
  3. Haiku Example

↑/↓ to navigate · Enter to set as default · s to use for this session · Esc to cancel`;

it("projects pointed model options but never sends numbered shortcuts", () => {
  const menu = readModelMenu("codex", codex)!;
  expect(menu.options).toMatchObject([
    { id: "1", selected: true },
    { id: "2", selected: false, description: "A smaller model" },
  ]);
  expect(menu.canNavigate).toBe(true);
  expect(menu.actions.map((action) => action.key)).toEqual(["enter", "esc"]);
  expect(menu.actions[0]?.label).toBe("下一步：选择推理强度");
  const other = readModelMenu("claude-code", claude)!;
  expect(other.actions.map((action) => action.key)).toEqual([
    "enter",
    "s",
    "esc",
  ]);
  expect(other.actions[0]?.label).toContain("影响新会话");
  expect(other.actions[1]?.label).toBe("仅用于当前会话");
});

it("rejects stale menus, ambiguous pointers, unknown agents and unrecognised screens", () => {
  expect(readModelMenu("codex", codex + "\n› next prompt")).toBeNull();
  expect(readModelMenu("claude", claude + "\n❯ next prompt")).toBeNull();
  expect(readModelMenu("claude", claude + "\n   ordinary output")).toBeNull();
  expect(readModelMenu("codex", codex.replace("  2.", "› 2."))).toBeNull();
  expect(readModelMenu("codex", codex.replace("› 1.", "  1."))).toBeNull();
  expect(readModelMenu(null, codex)).toBeNull();
  expect(
    readModelMenu(
      "codex",
      codex.replace("Select Model and Reasoning Effort", "Choose approval"),
    ),
  ).toBeNull();
  expect(readModelMenu("claude", claude.replace("  2.", "  1."))).toBeNull();
  expect(
    readModelMenu("codex", codex.replace("Press enter", "Press 1")),
  ).toBeNull();
});

it("recognises the next reasoning step and Claude's numbered model grammar", () => {
  expect(
    readModelMenu(
      "codex",
      codex.replace(
        "Select Model and Reasoning Effort",
        "Select reasoning effort",
      ),
    )?.title,
  ).toBe("推理强度");
  expect(
    readModelMenu("claude", claude.replace("↑/↓ to navigate · ", ""))
      ?.canNavigate,
  ).toBe(true);
});

it("recognises the model picker's effort control without mistaking it for a new assistant reply", () => {
  const screen = claude.replace(
    "↑/↓ to navigate · ",
    "  ● High effort ← → to adjust\n\n",
  );
  const menu = readModelMenu("claude-code", screen)!;
  expect(menu.effort).toBe("High");
  expect(menu.actions.slice(-2).map((a) => a.key)).toEqual(["left", "right"]);
  expect(menu.options.at(-1)?.description).toBe("");
  expect(menu.canNavigate).toBe(true);
  expect(
    readModelMenu(
      "claude-code",
      screen.replace("  2. Sonnet Example\n  3. Haiku Example\n", ""),
    ),
  ).toBeNull();
});
