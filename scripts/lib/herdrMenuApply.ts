import type { InteractionMenu } from "../../src/herdr/interactionMenu.ts";
import type { HerdrKey } from "../../src/herdr/contracts.ts";

export class MenuApplyError extends Error {
  readonly status = 409;
  constructor(
    message: string,
    readonly notSubmitted: boolean,
  ) {
    super(message);
  }
}
// Selection is local until Apply. Each remote mutation is sent once and read
// back before the next; changed questions/actions never inherit old choices.
export async function applyMenu(
  expected: InteractionMenu,
  choice: {
    action_id: string;
    option_id?: string;
    checked_ids?: readonly string[];
  },
  ports: {
    read(): Promise<InteractionMenu | null>;
    keys(keys: HerdrKey[]): Promise<void>;
    pause?(): Promise<void>;
  },
) {
  let wrote = false;
  const fail = () =>
    new MenuApplyError(
      "选项已变化或无法确认，请查看最新提示后重新选择。",
      !wrote,
    );
  const structure = (menu: InteractionMenu) =>
    JSON.stringify({
      title: menu.title,
      kind: menu.kind,
      effort: menu.effort,
      actions: menu.actions,
      options: menu.options.map(
        ({ selected: _selected, checked: _checked, ...option }) => option,
      ),
    });
  const signature = structure(expected);
  let current = expected;
  const action = expected.actions.find((a) => a.id === choice.action_id);
  if (!action || !["enter", "s"].includes(action.key)) throw fail();
  const multi = expected.kind === "multi-select";
  if (
    multi !== (choice.checked_ids !== undefined) ||
    (multi && choice.option_id !== undefined) ||
    (!multi && !expected.options.some((o) => o.id === choice.option_id)) ||
    (choice.checked_ids &&
      (new Set(choice.checked_ids).size !== choice.checked_ids.length ||
        choice.checked_ids.some(
          (id) => !expected.options.some((o) => o.id === id),
        )))
  )
    throw fail();
  const write = async (keys: HerdrKey[]) => {
    wrote = true;
    await ports.keys(keys);
  };
  const readBack = async (wanted: InteractionMenu) => {
    for (let attempt = 0; attempt < 12; attempt++) {
      const next = await ports.read();
      if (!next || structure(next) !== signature) throw fail();
      const state = (menu: InteractionMenu) =>
        JSON.stringify(menu.options.map((o) => [o.id, o.selected, o.checked]));
      if (state(next) === state(wanted)) {
        current = next;
        return;
      }
      if (state(next) !== state(current)) throw fail();
      await (ports.pause?.() ??
        new Promise((resolve) => setTimeout(resolve, 80)));
    }
    throw fail();
  };
  const move = async (id: string) => {
    const from = current.options.findIndex((o) => o.selected);
    const to = current.options.findIndex((o) => o.id === id);
    if (from < 0 || to < 0 || !current.canNavigate) throw fail();
    if (from !== to) {
      const wanted = {
        ...current,
        options: current.options.map((o, i) => ({ ...o, selected: i === to })),
      };
      await write(
        Array<HerdrKey>(Math.abs(to - from)).fill(to > from ? "down" : "up"),
      );
      await readBack(wanted);
    }
  };
  try {
    const fresh = await ports.read();
    if (!fresh || fresh.signature !== expected.signature) throw fail();
    current = fresh;
    if (multi) {
      const toggle = current.actions.find((a) => a.key === "space");
      if (!toggle) throw fail();
      for (const option of expected.options) {
        const checked = choice.checked_ids!.includes(option.id);
        if (
          current.options.find((o) => o.id === option.id)!.checked === checked
        )
          continue;
        await move(option.id);
        const wanted = {
          ...current,
          options: current.options.map((o) =>
            o.id === option.id ? { ...o, checked } : o,
          ),
        };
        await write([toggle.key]);
        await readBack(wanted);
      }
    } else await move(choice.option_id!);
    // One last fresh read also covers the no-navigation case.
    const before = await ports.read();
    if (!before || before.signature !== current.signature) throw fail();
    await write([action.key]);
  } catch (error) {
    if (error instanceof MenuApplyError) throw error;
    throw new MenuApplyError("操作结果未确认，请先核对当前提示。", !wrote);
  }
}
