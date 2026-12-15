import { expect, it } from "vitest";
import { readInteractionMenu } from "../../src/herdr/interactionMenu.ts";
import { applyMenu } from "./herdrMenuApply.ts";
import type { HerdrKey } from "../../src/herdr/contracts.ts";

function fixture(multi = false) {
  let pointer = 0;
  const checked = [true, false];
  let replaced = false;
  const writes: HerdrKey[][] = [];
  const screen = () =>
    multi
      ? `Select tools\n\n${pointer === 0 ? "❯" : " "} [${checked[0] ? "x" : " "}] Read files\n${pointer === 1 ? "❯" : " "} [${checked[1] ? "x" : " "}] Search files\n\n↑/↓ to navigate · Space to toggle · Enter to apply · Esc to cancel`
      : `Select model\n${pointer === 0 ? "›" : " "} 1. First\n${pointer === 1 ? "›" : " "} 2. Second\nPress enter to confirm, or esc to exit.`;
  const read = async () =>
    replaced ? null : readInteractionMenu("codex", screen());
  const keys = async (keys: HerdrKey[]) => {
    writes.push(keys);
    for (const key of keys) {
      if (key === "down") pointer++;
      if (key === "up") pointer--;
      if (key === "space") checked[pointer] = !checked[pointer];
    }
  };
  return {
    read,
    keys,
    writes,
    replace: () => {
      replaced = true;
    },
  };
}

it("applies a locally chosen model with an arrow walk, fresh readback and exactly one confirmation", async () => {
  const test = fixture();
  const menu = (await test.read())!;
  await applyMenu(
    menu,
    { option_id: "2", action_id: "0" },
    { ...test, pause: async () => {} },
  );
  expect(test.writes).toEqual([["down"], ["enter"]]);
});

it("turns a native checkbox selection into verified toggles and a single final Apply", async () => {
  const test = fixture(true);
  const menu = (await test.read())!;
  await applyMenu(
    menu,
    { checked_ids: ["1"], action_id: "0" },
    { ...test, pause: async () => {} },
  );
  expect(test.writes).toEqual([["space"], ["down"], ["space"], ["enter"]]);
});

it("never confirms changed prompts or retries a key whose reply was lost", async () => {
  const test = fixture();
  const menu = (await test.read())!;
  await expect(
    applyMenu(
      menu,
      { option_id: "2", action_id: "0" },
      {
        ...test,
        keys: async (keys) => {
          await test.keys(keys);
          test.replace();
        },
        pause: async () => {},
      },
    ),
  ).rejects.toMatchObject({ notSubmitted: false });
  expect(test.writes).toEqual([["down"]]);
  const lost = fixture();
  await expect(
    applyMenu(
      (await lost.read())!,
      { option_id: "2", action_id: "0" },
      {
        ...lost,
        keys: async (keys) => {
          await lost.keys(keys);
          throw new Error("lost reply");
        },
      },
    ),
  ).rejects.toMatchObject({ notSubmitted: false });
  expect(lost.writes).toEqual([["down"]]);
});

it("refuses stale screens and malformed local choices before sending any key", async () => {
  const test = fixture();
  const menu = (await test.read())!;
  await expect(
    applyMenu(menu, { option_id: "9", action_id: "0" }, test),
  ).rejects.toMatchObject({ notSubmitted: true });
  await expect(
    applyMenu(menu, { checked_ids: ["1"], action_id: "0" }, test),
  ).rejects.toMatchObject({ notSubmitted: true });
  test.replace();
  await expect(
    applyMenu(menu, { option_id: "1", action_id: "0" }, test),
  ).rejects.toMatchObject({ notSubmitted: true });
  expect(test.writes).toEqual([]);
});

it("waits for delayed screen redraws without resending the arrow walk", async () => {
  const test = fixture();
  const before = (await test.read())!;
  let stale = 0;
  await applyMenu(
    before,
    { option_id: "2", action_id: "0" },
    {
      ...test,
      keys: async (keys) => {
        await test.keys(keys);
        stale = 2;
      },
      read: async () => (stale-- > 0 ? before : test.read()),
      pause: async () => {},
    },
  );
  expect(test.writes).toEqual([["down"], ["enter"]]);
});
