import type { HerdrMenu } from "../herdr/contracts.ts";

// Claude can offer both a session-only action and a change to future defaults.
// Never choose between those actions based on their order in the footer.
export function directMenuAction(menu: HerdrMenu, nativeApply: boolean) {
  if (!nativeApply || !menu.canNavigate || menu.kind === "multi-select") return;
  const actions = menu.actions.filter(
    (action) => !action.cancel && !action.adjustment && action.id !== "92",
  );
  return actions.length === 1 ? actions[0] : undefined;
}
