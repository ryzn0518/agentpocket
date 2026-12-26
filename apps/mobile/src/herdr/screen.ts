import { parseAnsi, type AnsiSegment } from "../vendor/collie/ansi.ts";

// Reuse a parsed capture within a render without retaining other sessions.
export type Screen = string | AnsiSegment[];

export function screenRuns(screen: Screen) {
  return typeof screen === "string" ? parseAnsi(screen) : screen;
}

export function plainScreen(screen: Screen) {
  return screenRuns(screen)
    .map((run) => run.text)
    .join("");
}
