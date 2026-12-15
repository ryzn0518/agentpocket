// Extracted from AltanS/collie (MIT), d7d7ca2. See licenses/collie-MIT.txt.
// Semantic Block AST — the intermediate representation between the ANSI parse and the React
// renderer. `raw` mirrors terminal output verbatim; every other kind lifts a dialog into a typed
// payload the renderer draws as buttons. Those payloads are harness-NEUTRAL contracts, each in its
// own harness/*-model.ts (re-exported below): what ANY adapter promises when it emits that kind, so
// the renderers and the race guard are written against the model, never against a harness's
// internals. The discriminated union is shaped so further grammars (tool calls, …) are added as new
// `kind`s without disturbing these.
//
// The pipeline is: parseAnsi(text) → AnsiSegment[] → splitLines(segments) → StyledLine[] →
// buildBlocks(lines, ctx) → Block[]. splitLines (and the pure helpers below) live here; the
// block-BUILDING step is the harness DISPATCHER (harness/index) routing to a per-agent adapter, so
// this core module has NO dependency on the agent grammars — the edge is one-way, which is what lets
// an adapter import this AST without forming a cycle. These functions are PURE (no React) and,
// together with the parser, run once per unique text (memoised by the renderer), so they're off the
// hot polling path. The Claude grammars themselves (prompt-select detection, chrome stripping) live
// in harness/claude; which agents get them is decided by the adapter registry (harness/registry).
//
// Invariant (relied on by find-in-output): joining every RAW block's line text with "\n" reproduces
// the visible mirror text character-for-character. Find operates on global character offsets over
// that string; a prompt-select block is rendered as buttons, so its text is NOT part of that space
// (find covers the raw mirror only).
import type { AnsiSegment } from "./ansi.ts";

import { FRAME_EDGE_GLYPH_CLASS, PURE_HORIZONTAL_RULE_GLYPH_CLASS } from "./rule-glyphs.ts";

/** One visual line: the styled segments that make it up, with the line-terminating "\n" removed. */
export interface StyledLine {
    segments: AnsiSegment[];
    /** Shared structural-clipping marker: keep this terminal-width row on one visual row only while wrapping. */
    noWrap?: true;
}

/**
 * Split parsed segments into visual lines at "\n" boundaries. The newline characters become the
 * separators *between* lines and are dropped from segment text, so `lines.map(text).join("\n")`
 * reconstructs the original visible string exactly.
 *
 * A segment whose text has no newline is reused as-is (no allocation). A segment carrying newline(s)
 * is sliced into per-line pieces that each keep the original segment's style/flags — so a styled run
 * straddling a line break stays styled on both sides. Empty pieces (adjacent newlines, or a leading/
 * trailing newline) contribute no segment but still open/close a line, preserving blank lines.
 */
export function splitLines(segments: AnsiSegment[]): StyledLine[] {
    const lines: StyledLine[] = [];
    let current: AnsiSegment[] = [];
    for (const seg of segments) {
        const t = seg.text;
        if (t.indexOf("\n") === -1) {
            // Common case (parser flushes at every "\n", so most segments have none): reuse verbatim.
            current.push(seg);
            continue;
        }
        // Segment contains one or more newlines: distribute its text across the lines it spans, cloning
        // the style onto each non-empty piece.
        let start = 0;
        for (;;) {
            const idx = t.indexOf("\n", start);
            const end = idx === -1 ? t.length : idx;
            if (end > start)
                current.push({ ...seg, text: t.slice(start, end) });
            if (idx === -1)
                break;
            lines.push(styledLine(current));
            current = [];
            start = idx + 1;
        }
    }
    // The trailing run (after the last "\n", or the whole input if it had none) is the final line —
    // pushed even when empty so a trailing newline yields a terminating blank line.
    lines.push(styledLine(current));
    return lines;
}

// A terminal-width horizontal border is visually useless when browser wrapping turns it into several rows.
// This deliberately accepts only one repeated horizontal rule glyph (apart from terminal padding): mixed
// rows, corners/tables, prose, ASCII rules, and labels outside LABELLED_RULE_ROW keep ordinary wrapping.
//
// Twenty stands on two facts of its own, and deliberately cites no other threshold. (1) Nothing in prose,
// markdown or code runs to twenty IDENTICAL rule glyphs, so the classifier cannot fire on real content.
// (2) Below roughly twenty columns a row already fits the narrowest mirror without wrapping, so clipping
// it would buy nothing — the only rows worth clipping are the ones wide enough to wrap.
//
// An earlier revision derived this number from the Claude grammar's own 20-glyph box-border run. That run
// no longer exists: it was a hidden assumption that the pane is at least twenty columns wide, which is
// exactly what stalled the reply guard on a 19-column pane (issue #76), and markers.ts replaced it with a
// display-cell floor. Do not re-couple the two. They classify borders for different consumers with
// opposite failure costs — a false positive there types Enter into the wrong screen, a false positive here
// crops a short rule — so they share the glyph alphabet in rule-glyphs.ts and nothing else.
const MIN_NO_WRAP_BORDER_LENGTH = 20;

const PURE_HORIZONTAL_BORDER = new RegExp(`^([${PURE_HORIZONTAL_RULE_GLYPH_CLASS}])\\1{${MIN_NO_WRAP_BORDER_LENGTH - 1},}$`);

// A LABELLED TERMINAL RULE: a short rule, one label, then a rule that runs to the row's end. It
// falls through the bare-border test because the label interrupts its repetition. The complete row
// shape is the guard: clipping hides a row's right edge, and only its captured rule runs are
// decorative, so a table, code, diff, prose, or a label carrying a rule glyph keeps ordinary
// wrapping and untouched segment presentation.
//
// The leading run is deliberately short; the trailing run is long enough that it would wrap on the
// narrowest mirror. Leading and trailing glyphs are captured separately, so they may differ.
const MAX_LEADING_RULE_RUN = 4;

const MIN_TRAILING_RULE_RUN = 20;

const RULE = PURE_HORIZONTAL_RULE_GLYPH_CLASS;

const LABELLED_RULE_ROW = new RegExp(`^\\s*(([${RULE}])\\2{0,${MAX_LEADING_RULE_RUN - 1}}) +` + // a short leading rule
    `[^${RULE}\\s](?:[^${RULE}]*[^${RULE}\\s])? +` + // the label: no rule glyph, no edge space
    `(([${RULE}])\\4{${MIN_TRAILING_RULE_RUN - 1},})\\s*$`);

interface TextRange {
    start: number;
    end: number;
}

interface LabelledRuleRow {
    leading: TextRange;
    trailing: TextRange;
}

/** The one strict classifier owns both labelled-row clipping and its decorative rule ranges. */
function labelledRuleRow(text: string): LabelledRuleRow | null {
    const match = LABELLED_RULE_ROW.exec(text);
    if (!match)
        return null;
    const leading = match[1]!;
    const trailing = match[3]!;
    // The expression anchors the whole line; before the leading capture is whitespace only, and the
    // label cannot contain a rule glyph, so these locate the exact captured runs without a second
    // predicate or a looser scan.
    const leadingStart = match[0].indexOf(leading);
    const trailingStart = match[0].lastIndexOf(trailing);
    return {
        leading: { start: leadingStart, end: leadingStart + leading.length },
        trailing: { start: trailingStart, end: trailingStart + trailing.length },
    };
}

function segmentPiece(segment: AnsiSegment, start: number, end: number, muted: boolean): AnsiSegment {
    if (start === 0 && end === segment.text.length && muted === segment.muted)
        return segment;
    return { ...segment, text: segment.text.slice(start, end), muted };
}

/** Split only at labelled-rule boundaries, retaining every original style field and untouched identity. */
function muteRanges(segments: AnsiSegment[], ranges: readonly TextRange[]): AnsiSegment[] {
    const refined: AnsiSegment[] = [];
    let changed = false;
    let offset = 0;
    for (const segment of segments) {
        const segmentStart = offset;
        const segmentEnd = segmentStart + segment.text.length;
        offset = segmentEnd;
        const firstPiece = refined.length;
        let at = segmentStart;
        for (const range of ranges) {
            const start = Math.max(at, range.start);
            const end = Math.min(segmentEnd, range.end);
            if (start >= end)
                continue;
            if (at < start)
                refined.push(segmentPiece(segment, at - segmentStart, start - segmentStart, false));
            refined.push(segmentPiece(segment, start - segmentStart, end - segmentStart, true));
            at = end;
        }
        if (at < segmentEnd)
            refined.push(segmentPiece(segment, at - segmentStart, segment.text.length, false));
        if (refined.length !== firstPiece + 1 || refined[firstPiece] !== segment)
            changed = true;
    }
    return changed ? refined : segments;
}

// A FRAMED ROW: the first and the last non-space glyph are both frame edges (a boxed TUI menu row, a
// panel border). Herdr spawns panes at desktop width while a phone mirror shows ~45 columns, so
// wrapping such a row splits it across two or three ragged visual lines: the frame scrambles and the
// inverse-video selection is shredded, exactly while the operator drives that menu from the Keys pad.
// Clipped instead — the selection marker sits at the line's left edge, so what overflows is the part
// that carries the least. A leading edge alone is NOT enough (`tree` output starts with "│"), and one
// glyph cannot be both edges.
const FRAME_ROW = new RegExp(`^\\s*[${FRAME_EDGE_GLYPH_CLASS}].*[${FRAME_EDGE_GLYPH_CLASS}]\\s*$`);

function styledLine(segments: AnsiSegment[]): StyledLine {
    const text = segments.map((segment) => segment.text).join("");
    const labelled = labelledRuleRow(text);
    if (PURE_HORIZONTAL_BORDER.test(text.trim()) || labelled || FRAME_ROW.test(text)) {
        return { segments: labelled ? muteRanges(segments, [labelled.leading, labelled.trailing]) : segments, noWrap: true };
    }
    return { segments };
}

// The generic StyledLine probes. They live HERE, in the core AST module that imports nothing
// from harness/, because they are properties of a StyledLine and of no grammar: the renderer
// (components/ansi-output.tsx) and every harness adapter need them, and a second copy in a
// harness-specific module would make a neutral consumer import a harness. harness/claude/markers
// re-exports them so the Claude grammars keep their one import site.
/** The visible text of a line: its segments' text concatenated (the "\n" separator lives between
 *  lines, so a single line's text never contains one). */
export function lineText(line: StyledLine): string {
    return line.segments.map((s) => s.text).join("");
}

/** True when a line is empty or only whitespace. */
export function isBlank(text: string): boolean {
    return text.trim().length === 0;
}

// The question marks a dialog's question may carry: the ASCII "?", the fullwidth "？" (U+FF1F) that
// Japanese and Chinese text ends a question with, and the Arabic "؟" (U+061F). The Greek question
// mark is the ";" of ordinary prose, so it is not one.
const QUESTION_MARK = /[?\uFF1F\u061F]/;

/** True when a row carries a question mark in any of the scripts above. The harness readers find a
 *  dialog's question by this, so a question that ends in "？" is still a question. */
export function hasQuestionMark(text: string): boolean {
    return QUESTION_MARK.test(text);
}

/** The index of the last row holding visible text, or -1 when every row is blank. */
export function lastNonBlankIndex(texts: readonly string[]): number {
    let i = texts.length - 1;
    while (i >= 0 && isBlank(texts[i]!))
        i--;
    return i;
}

export { type AnsiSegment, PURE_HORIZONTAL_RULE_GLYPH_CLASS, FRAME_EDGE_GLYPH_CLASS };
