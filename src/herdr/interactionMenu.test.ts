import { expect, it } from "vitest";
import { readInteractionMenu } from "./interactionMenu.ts";

// Constructed public protocol shapes, never user terminal captures.
const mode = `Choose mode

› 1. Ask before changes  Current setting
  2. Read only

↑/↓ to navigate · Enter to confirm · Esc to cancel`;
const multi = `Select tools

❯ [x] Read files
  [ ] Search files
  [x] Run commands

↑/↓ to navigate · Space to toggle · Enter to apply · Esc to cancel`;

it("extends model menus with explicit arrow lists without committing numbered shortcuts", () => {
  const menu = readInteractionMenu("codex", mode)!;
  expect(menu.kind).toBe("select");
  expect(menu.options).toMatchObject([
    {
      id: "1",
      label: "Ask before changes",
      selected: true,
      description: "Current setting",
    },
    { id: "2", label: "Read only", selected: false },
  ]);
  expect(menu.actions.map((a) => a.key)).toEqual(["enter", "esc"]);
  expect(menu.signature).toBe(mode);
  expect(
    readInteractionMenu("codex", mode.replace("Choose mode", "Select model"))
      ?.kind,
  ).toBe("model");
});

it("keeps multi-select focus, checked state, toggle and confirmation distinct", () => {
  const menu = readInteractionMenu("claude-code", multi)!;
  expect(menu.kind).toBe("multi-select");
  expect(menu.options.map((o) => [o.selected, o.checked])).toEqual([
    [true, true],
    [false, false],
    [false, true],
  ]);
  expect(menu.actions.map((a) => a.key)).toEqual(["space", "enter", "esc"]);
  expect(
    readInteractionMenu(
      "claude-code",
      multi.replace("[x] Run commands", "[ ] Run commands"),
    )?.signature,
  ).not.toBe(menu.signature);
});

it("refuses ambiguous, stale, incomplete and input-bearing menus", () => {
  for (const text of [
    mode + "\n› a new prompt",
    mode.replace("Choose mode", "Would you approve this command?"),
    mode.replace("  2.", "› 2."),
    mode.replace("  2.", "  1."),
    mode.replace("↑/↓ to navigate · ", ""),
    mode.replace("Read only", "Type something."),
    mode.replace("› 1.", "  1."),
    mode.replace("Enter to confirm", "9 to confirm"),
    mode.replace("Esc to cancel", "q to quit"),
    mode + "\n  a description below the footer",
    multi.replace("Space to toggle · ", ""),
    multi.replace("  [ ] Search files", "  Search files"),
    multi.replace(
      "  [x] Run commands",
      "  [x] Run commands\n     wrapped unknown line",
    ),
  ])
    expect(readInteractionMenu("claude", text), text).toBeNull();
  expect(readInteractionMenu(null, mode)).toBeNull();
  expect(readInteractionMenu("unknown", multi)).toBeNull();
});
