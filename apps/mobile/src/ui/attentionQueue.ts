import type { HerdrAgent } from "../herdr/contracts.ts";

// Keep the current slot even after an answer changes its status. Otherwise
// resolving B in A → B → C would send the next swipe back to A.
export function attentionQueue(
  previous: readonly string[],
  blocked: readonly HerdrAgent[],
  current: string,
) {
  const remaining = new Set(blocked.map((agent) => agent.terminal_id));
  const order = previous.filter((id) => remaining.has(id) || id === current);
  for (const id of order) remaining.delete(id);
  return [...order, ...remaining];
}

export type Direction = "previous" | "next";

export function neighbor(
  order: readonly string[],
  current: string,
  direction: Direction,
) {
  const index = order.indexOf(current);
  if (index < 0) return direction === "next" ? order[0] : order.at(-1);
  const step = direction === "next" ? 1 : -1;
  const id = order[(index + step + order.length) % order.length];
  return id === current ? undefined : id;
}

export function swipeDirection(dx: number, dy: number): Direction | null {
  if (Math.abs(dx) < 44 || Math.abs(dx) < 1.5 * Math.abs(dy)) return null;
  return dx < 0 ? "next" : "previous";
}
