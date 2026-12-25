import type { HerdrAgent } from "../herdr/contracts.ts";
import { boardSections, machineSections } from "../herdr/presentation.ts";

type Group = HerdrAgent["agent_status"] | "pinned";
export type SessionGroup = ReturnType<typeof machineSections>[number] & {
  group?: Group;
  machine?: string;
};

// Every window has one home. A pending decision always outranks its star.
export function sessionGroups(
  sections: ReturnType<typeof boardSections>,
  pinned: ReadonlySet<string>,
  collapsed: ReadonlySet<string>,
  byMachine: boolean,
): SessionGroup[] {
  if (byMachine)
    return machineSections(sections, new Set()).map((section) => {
      const key = "machine/" + section.key;
      return {
        ...section,
        key,
        machine: section.key,
        data: collapsed.has(key) ? [] : section.data,
      };
    });
  const groups: SessionGroup[] = [];
  const add = (group: Group, data: HerdrAgent[]) => {
    if (!data.length) return;
    const key = "status/" + group;
    groups.push({
      key,
      group,
      count: data.length,
      pending: group === "blocked" ? data.length : 0,
      data: collapsed.has(key) ? [] : data,
    });
  };
  const starred = (a: HerdrAgent) => pinned.has(a.terminal_id);
  add("blocked", sections.find((s) => s.status === "blocked")?.data ?? []);
  const others = sections.filter((s) => s.status !== "blocked");
  add(
    "pinned",
    others.flatMap((s) => s.data.filter(starred)),
  );
  for (const { status, data } of others)
    add(
      status,
      data.filter((a) => !starred(a)),
    );
  return groups;
}

// Store only opaque terminal identities in memory, never names or output.
export function navigationKey(agent: HerdrAgent) {
  return JSON.stringify([agent.backend, agent.pane_id, agent.terminal_id]);
}
export function rememberVisit(recent: readonly string[], key: string) {
  return [key, ...recent.filter((k) => k !== key)].slice(0, 10);
}
export function recentSessions(
  agents: readonly HerdrAgent[],
  recent: readonly string[],
) {
  const active = new Map(agents.map((a) => [navigationKey(a), a]));
  return recent.flatMap((key) => active.get(key) ?? []);
}

export type SwitchFilter = "all" | "blocked" | "recent" | "pinned";
export function switchTargets(
  agents: readonly HerdrAgent[],
  current: HerdrAgent,
  recent: readonly string[],
  pinned: ReadonlySet<string>,
  filter: SwitchFilter,
  query: string,
) {
  const other = agents.filter((a) => a.terminal_id !== current.terminal_id);
  const matches = boardSections(other, "全部", query, pinned).flatMap(
    (s) => s.data,
  );
  switch (filter) {
    case "recent":
      return recentSessions(matches, recent);
    case "pinned":
      return matches.filter((a) => pinned.has(a.terminal_id));
    case "blocked":
      return matches.filter((a) => a.agent_status === "blocked");
    case "all":
      return matches;
  }
}
