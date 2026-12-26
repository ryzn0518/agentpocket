import { expect, it } from "vitest";
import type { HerdrAgent } from "../herdr/contracts.ts";
import { attentionQueue, neighbor, swipeDirection } from "./attentionQueue.ts";

function blocked(...ids: string[]): HerdrAgent[] {
  return ids.map((id) => ({
    terminal_id: id,
    pane_id: id,
    agent: "codex",
    agent_status: "blocked",
    name: null,
    title: null,
  }));
}

it("wraps both ways between blocked sessions on different machines", () => {
  const order = attentionQueue(
    [],
    blocked("one/t1", "two/t1", "three/t1"),
    "one/t1",
  );
  expect(neighbor(order, "one/t1", "previous")).toBe("three/t1");
  expect(neighbor(order, "one/t1", "next")).toBe("two/t1");
  expect(neighbor(order, "three/t1", "next")).toBe("one/t1");
});

it("keeps the cursor after an answer, then skips the resolved window", () => {
  const initial = ["a", "b", "c"];
  const resolved = attentionQueue(initial, blocked("c", "a"), "b");
  expect(neighbor(resolved, "b", "previous")).toBe("a");
  expect(neighbor(resolved, "b", "next")).toBe("c");
  const afterSwipe = attentionQueue(resolved, blocked("a", "c"), "c");
  expect(neighbor(afterSwipe, "c", "previous")).toBe("a");
});

it("drops missing targets and appends new prompts without shuffling the queue", () => {
  expect(attentionQueue(["a", "b", "c"], blocked("d", "c", "a"), "a")).toEqual([
    "a",
    "c",
    "d",
  ]);
});

it("allows entry from an unrelated window but never selects itself", () => {
  expect(neighbor(["a", "b"], "working", "next")).toBe("a");
  expect(neighbor(["a", "b"], "working", "previous")).toBe("b");
  expect(neighbor(["a"], "working", "previous")).toBe("a");
  expect(neighbor(["a"], "a", "next")).toBeUndefined();
  expect(neighbor([], "a", "previous")).toBeUndefined();
});

it("requires a deliberate horizontal swipe and follows the page direction", () => {
  expect(swipeDirection(-58, 14)).toBe("next");
  expect(swipeDirection(44, -8)).toBe("previous");
  expect(swipeDirection(0, 0)).toBeNull();
  expect(swipeDirection(-36, 0)).toBeNull();
  expect(swipeDirection(120, -124)).toBeNull();
});
