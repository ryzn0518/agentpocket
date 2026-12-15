// Extracted from AltanS/collie (MIT), d7d7ca2. See licenses/collie-MIT.txt.
import { isBlank, lastNonBlankIndex, lineText, type StyledLine } from "../../blocks.ts";

/** Drop TRAILING whitespace only. Codex pads rows to the pane width; an anchored `…$` regex
 *  would never match without this. Leading whitespace is load-bearing (it distinguishes the
 *  selected `› 1.` option row from the unselected `  2.` one), so it stays. */
export function rstrip(text: string): string {
    return text.replace(/\s+$/, "");
}

// Codex separates every section of a screen — prompt/status, options/footer, question/options —
// with exactly one blank row (every 2026-08-22 capture). The gap helpers accept up to two so a
// repaint wobble doesn't refuse a healthy frame; more means the rows aren't one widget.
const MAX_SECTION_GAP = 2;

/** The nearest non-blank row at or above `i`, or -1 when the blank gap exceeds the bound. */
export function skipBlanksUp(texts: string[], i: number): number {
    let gap = 0;
    while (i >= 0 && isBlank(texts[i]!)) {
        i--;
        if (++gap > MAX_SECTION_GAP)
            return -1;
    }
    return i;
}

/** Join rstripped line text over `[from, to)` — the dialog signature the race guard compares. */
export function regionSignature(lines: StyledLine[], from: number, to: number): string {
    return lines
        .slice(from, to)
        .map((l) => rstrip(lineText(l)))
        .join("\n");
}

export { lineText, lastNonBlankIndex, isBlank, type StyledLine };
