import { expect, it } from "vitest";
import { boardSections } from "../herdr/presentation.ts";
import type { HerdrAgent } from "../herdr/contracts.ts";
import {
  navigationKey,
  rememberVisit,
  sessionGroups,
  switchTargets,
  recentSessions,
} from "./sessionNavigation.ts";
function agent(id: string, status: HerdrAgent["agent_status"]): HerdrAgent {
  return {
    terminal_id: id,
    pane_id: id,
    name: "Project",
    title: null,
    agent: "codex",
    agent_status: status,
  };
}
const a = agent("lab/t1", "blocked"),
  b = agent("desk/t2", "working"),
  c = agent("desk/t3", "blocked"),
  d = agent("lab/t4", "idle");
const agents = [a, b, c, d],
  pinned = new Set([c.terminal_id, d.terminal_id]);
const rows = boardSections(agents, "全部", "", pinned);
it("surfaces decisions from all machines exactly once, then stars", () => {
  const groups = sessionGroups(rows, pinned, new Set(), false);
  expect(groups.map((s) => s.data)).toEqual([[c, a], [d], [b]]);
  const folded = new Set([groups[0]!.key]);
  expect(sessionGroups(rows, pinned, folded, false)[0]).toMatchObject({
    pending: 2,
    data: [],
  });
  expect(sessionGroups(rows, pinned, folded, true).map((s) => s.data)).toEqual([
    [c, b],
    [a, d],
  ]);
  expect(
    sessionGroups(rows, pinned, new Set(["machine/desk"]), true)[0],
  ).toMatchObject({ machine: "desk", count: 2, pending: 1, data: [] });
  expect(
    sessionGroups(
      boardSections(agents, "lab", "", pinned),
      pinned,
      new Set(),
      false,
    ).flatMap((s) => s.data),
  ).toEqual([a, d]);
});
it("switches to live session objects, scoped by full address and backend", () => {
  const recent = [a, b, c, b].reduce(
    (r, x) => rememberVisit(r, navigationKey(x)),
    [] as string[],
  );
  const next = { ...c, title: "Updated", agent_status: "done" as const };
  expect(recentSessions([a, next, b, d], recent)).toEqual([b, next, a]);
  expect(
    recentSessions(
      [
        { ...b, backend: "rex" },
        { ...c, pane_id: "other/t3" },
      ],
      recent,
    ),
  ).toEqual([]);
  expect(switchTargets(agents, b, recent, pinned, "recent", "")).toEqual([
    c,
    a,
  ]);
  expect(switchTargets(agents, b, recent, pinned, "recent", "lab")).toEqual([
    a,
  ]);
  expect(switchTargets(agents, b, recent, pinned, "pinned", "")).toEqual([
    c,
    d,
  ]);
  expect(switchTargets(agents, c, recent, pinned, "blocked", "")).toEqual([a]);
  expect(switchTargets(agents, b, recent, pinned, "all", "desk")).toEqual([c]);
  expect(switchTargets([a, next], a, recent, pinned, "blocked", "")).toEqual(
    [],
  );
  expect(
    rememberVisit(
      Array.from({ length: 10 }, (_, i) => String(i)),
      "new",
    ),
  ).toHaveLength(10);
});
