// Herdr returns an entire window, not a page of deltas. Only prepend rows
// preceding an identifiable boundary. Never concatenate two full screens.
export function olderRows(window: string, visible: string): string | null {
  const screen = visible.trimEnd();
  const capture = window.trimEnd();
  if (!screen.trim()) return null;
  if (capture === screen) return "";
  if (capture.endsWith("\n" + screen)) return capture.slice(0, -screen.length);

  // The prompt, spinner and cursor can change during the read. A unique
  // multi-line anchor keeps the previously displayed rows intact.
  const rows = screen.split("\n");
  if (rows.length < 4) return null;
  const anchor = rows.slice(0, 3).join("\n") + "\n";
  if (anchor.trim().length < 8) return null;
  const data = "\n" + capture;
  const marker = "\n" + anchor;
  const start = data.indexOf(marker);
  return start >= 0 && start === data.lastIndexOf(marker)
    ? capture.slice(0, start)
    : null;
}

export function nextHistorySize(lines: number) {
  if (lines < 200) return 200;
  if (lines < 500) return 500;
  if (lines < 1000) return 1000;
  return null;
}
