import { expect, it } from "vitest";
import type { HerdrMenu } from "../herdr/contracts.ts";
import { directMenuAction } from "./menuSelection.ts";

const confirm = { id: "1", label: "确认", cancel: false };
const menu: HerdrMenu = {
  id: "example",
  title: "选择模式",
  kind: "select",
  canNavigate: true,
  options: [
    { id: "1", label: "A", description: "", selected: true },
    { id: "2", label: "B", description: "", selected: false },
  ],
  actions: [
    { id: "0", label: "取消", cancel: true },
    { id: "90", label: "推理 −", cancel: false, adjustment: true },
    confirm,
  ],
};

it("only uses the unique apply action for a navigable single choice", () => {
  expect(directMenuAction(menu, true)).toBe(confirm);
  expect(directMenuAction(menu, false)).toBeUndefined();
  expect(
    directMenuAction({ ...menu, canNavigate: false }, true),
  ).toBeUndefined();
  expect(
    directMenuAction({ ...menu, kind: "multi-select" }, true),
  ).toBeUndefined();
});

it("never picks a default on behalf of a user choosing between scopes", () => {
  const actions = [
    { id: "0", label: "设为默认", cancel: false },
    { id: "1", label: "仅本次", cancel: false },
  ];
  expect(
    directMenuAction({ ...menu, kind: "model", actions }, true),
  ).toBeUndefined();
});
