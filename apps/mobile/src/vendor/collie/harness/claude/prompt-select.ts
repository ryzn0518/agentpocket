// Extracted from AltanS/collie (MIT), d7d7ca2. See licenses/collie-MIT.txt.
// Prompt-select detection — the grammar that recognises a Claude Code single-choice dialog sitting
// at the TAIL of a pane buffer (AskUserQuestion selects, permission prompts, the folder-trust
// prompt, and plan approval) and lifts it into a `PromptModel` the UI renders as native buttons.
//
// Everything here is a PURE function over `StyledLine[]`, driven entirely by the fixture corpus
// (web/src/fixtures/panes/*.txt). It never touches a pane or the network. The tail invariant is the
// backbone: the dialog's footer hint bar is the LAST non-blank line of the buffer, so a menu that
// has scrolled up (with real output below it) simply doesn't match — the false-positive guard.
import type { AnsiSegment } from "../../ansi.ts";

import type { StyledLine } from "../../blocks.ts";

import { ASK_FORM_HEADER, classifyFooter, selectFooterStart, hasQuestionMark, isBlank, isHorizontalRule, isMultiStepHeader, isRuleRow, lineText, namesPermissionDialog, planFooterLeadRow, questionRowText } from "./markers.ts";

import type { AnswerFieldPointer, PromptFamily, PromptFeedback, PromptModel, PromptOption, PromptSubjectLine } from "../prompt-model.ts";

import { readIsUnstyled } from "../../surface/frame.ts";

import { pointerWalk } from "../menu-hints.ts";

import { REGION_SCAN_WINDOW } from "./region-top.ts";

import { ownCountdown, STEADY_CLOCK } from "./countdown.ts";

// Lines above the first option to fold into the signature — enough to capture a dialog's subject
// (the diff/command shown above the question), which is what distinguishes two same-shaped prompts.
// A false "changed" (over-wide capture) is a refresh, whereas a false match types a keystroke into a
// terminal, so we err wide. But a blocked dialog does NOT mean a still transcript: a subagent's
// dialog waits while the main thread's tool row ticks a timer above it (Claude Code 2.1.325). So a
// dialog whose own top edge is found binds and compares its own rows instead (`askRegion`,
// `bindRegion`); only a dialog with no edge in the read still leans on this window.
const SIGNATURE_LOOKBACK = 40;

/**
 * A dialog's region signature: the lines [`from` … `footer`], joined. Pure of the `lines` array's
 * own offset, so the frozen model and a fresh re-derivation of the SAME dialog produce equal
 * strings — which is what the race guards compare. Shared with the generic menu grammar (menu.ts),
 * which anchors `from` at its region's rule instead of a lookback window; the lookback is the
 * CALLER's policy, not the signature's.
 */
export function regionSignature(texts: string[], from: number, footer: number): string {
    return texts.slice(Math.max(0, from), footer + 1).join("\n");
}

/** What a feedback row's line collapses to in the core signature — a constant, so the row's contents
 *  (which the feedback flow fills by design) can't move the dialog's identity. */
const FEEDBACK_ROW_TOKEN = "\u0000feedback-row";

// The footer's `ctrl+g to edit in <editor> · ` hint, through its separator. Claude prints it only while
// an input field has focus (ASK_FIELD_NOTES.md), so the answer recipe's own focusing key would read as
// another dialog. The editor's name is whatever `$EDITOR` says, possibly several words. Stripped from
// the FOOTER row only, so a question or option that quotes the phrase is still compared, and so is the
// plan footer's path after it; the entry guard's byte-faithful `signature` keeps the hint.
const EDITOR_HINT = /ctrl\+g to edit in [^·]+· /;

/**
 * The same region, normalised against the two things the feedback flow changes ON PURPOSE: every `❯`
 * pointer glyph becomes a space, and the feedback row COLLAPSES to a single constant. What remains —
 * the subject above the options, the question, every other row's text, the footer — still breaks the
 * moment a DIFFERENT dialog renders in the same shape, which is the property the guard needs. See
 * `PromptModel.coreSignature`; the preview grammar's `coreSignature` is the same idea.
 *
 * `feedbackLines` is the row AND every line its value has wrapped onto, collapsed to ONE token rather
 * than mapped one-for-one: the wrap COUNT is a function of the text, so a token per line would move
 * this signature every time the value grew a line — which is exactly the drift it exists to absorb.
 *
 * Callers anchor `from` at the QUESTION, not at `signature`'s lookback window. Measured: typing into
 * the input grows the dialog, the terminal re-flows to fit, and the SUBJECT ABOVE THE QUESTION comes
 * back differently laid out — so any window that reaches up into the plan body moves under the
 * feedback flow's own keystrokes and no mid-flight comparison built on it can hold. What this costs is
 * real and bounded: two plan dialogs with the same question and the same option labels are
 * indistinguishable to it. Carrying that weight instead are the ENTRY guard (full `signature`,
 * including the subject), the read-back that requires our own text verbatim, and the final keystroke
 * being region-bound to a fresh read — see lib/prompt-action.ts.
 */
export function coreRegionSignature(texts: string[], from: number, footer: number, feedbackLines: ReadonlySet<number>): string {
    const start = Math.max(0, from);
    const out: string[] = [];
    let collapsed = false;
    for (let i = start; i <= footer; i++) {
        if (feedbackLines.has(i)) {
            if (!collapsed)
                out.push(FEEDBACK_ROW_TOKEN);
            collapsed = true;
            continue;
        }
        // trimEnd: the blank line between question and options comes back as "" or as padding spaces
        // depending on how the screen last re-flowed (observed both within one dialog). That is noise
        // about layout, not about identity. `signature` stays byte-faithful — the bridge has to find it.
        const row = texts[i]!.replaceAll("❯", " ").trimEnd();
        out.push(i === footer ? row.replace(EDITOR_HINT, "") : row);
    }
    return out.join("\n");
}

// A numbered menu row: an optional "❯ " pointer (the currently-highlighted option), then "N." then
// the label. Matched on the TRIMMED line text (leading indentation varies per dialog). The literal
// dot after the number is what separates a real option ("1. Yes") from a diff line-number
// ("1 hello") or a rating colon-list ("1: Bad  2: Fine") — neither of which is a menu row.
const OPTION_ROW = /^(?:❯\s*)?(\d+)\.\s+(.+)$/;

interface OptionRow {
    /** Index of this row in the input `lines` array. */
    index: number;
    /** The option's own number (what the user would press). */
    n: number;
    label: string;
}

/** Parse a numbered menu row ("❯ 2. Label" / "2. Label") into its number + label, or null.
 *  Shared with the wizard grammar (wizard.ts) — the multi-question dialog uses the same row shape. */
export function parseOptionRow(text: string): {
    n: number;
    label: string;
} | null {
    const m = OPTION_ROW.exec(text.trim());
    if (!m)
        return null;
    return { n: Number(m[1]), label: m[2]!.trim() };
}

// A Claude single-choice menu ALWAYS restarts its numbering at 1 directly above the footer, so the
// menu is the maximal SUFFIX of the collected rows reading 1,2,…,m; stray numbered lines from the
// dialog BODY (a plan's "1./2./3." steps, say) sit ABOVE it and are excluded. Walk up from the last
// row while each is exactly one less than the row below, then require the run to start at 1.
// Invariant: the menu's first number is 1 and the body row above it is ≥1, so `bodyLast === 0` is
// impossible — the descending walk always breaks exactly at the menu boundary. Empty when the tail
// isn't a real menu (first number ≠ 1). Generic over the two grammars' row shapes (both carry `n`).
// Shared with the wizard grammar (wizard.ts), which has the identical body-list hazard.
export function trailingMenuRows<T extends {
    n: number;
}>(rows: T[]): T[] {
    if (rows.length === 0)
        return [];
    let s = rows.length - 1;
    while (s > 0 && rows[s - 1]!.n === rows[s]!.n - 1)
        s--;
    return rows[s]!.n === 1 ? rows.slice(s) : [];
}

// Free-text escape rows are answered by TYPING, not a keystroke — the app's composer already covers
// that — so they are never up-levelled into a button (spec T2). The two known phrases:
// "Type something." (AskUserQuestion) and "Tell Claude what to change" (plan approval).
// Shared with the wizard grammar (wizard.ts), which drops the same rows.
export function isFreeTextLabel(label: string): boolean {
    return /^type something\b/i.test(label) || /^tell claude what to change\b/i.test(label);
}

// AskUserQuestion's escape row. Claude Code 2.1.283 rules it off from the answers above it.
const CHAT_ESCAPE_ROW = /^chat about this\b/i;

/**
 * Which row of an AskUserQuestion menu is its "Type something." text field, as an index into `menu`,
 * or -1. Found by POSITION, because the label is the placeholder only while the field is empty: once
 * someone types, the row reads "3. my own answer". On Claude Code 2.1.283 the field is the row right
 * above the rule that sets off "Chat about this". A dialog without that escape row falls back to the
 * placeholder label. Shared with the wizard grammar (wizard.ts), whose question step has the same rows.
 */
export function freeTextRowIndex(texts: string[], menu: readonly {
    index: number;
    label: string;
}[]): number {
    const chat = menu.findIndex((row) => CHAT_ESCAPE_ROW.test(row.label));
    if (chat > 0) {
        const above = menu[chat - 1]!;
        for (let i = above.index + 1; i < menu[chat]!.index; i++) {
            if (isRuleRow(texts, i))
                return chat - 1;
        }
    }
    return menu.findIndex((row) => isFreeTextLabel(row.label));
}

// The placeholders of the permission dialog's amend note (Tab on the Yes or the No row, measured on
// Claude Code 2.1.283). WebFetch's "No, and tell Claude what to do differently (esc)" is a real
// option, not a field: it carries the "(esc)" key suffix, which a placeholder never does.
const AMEND_PLACEHOLDER = /^(?:yes, and tell claude what to do next|no, and tell claude what to do differently)$/i;

const AMEND_ROW = /^(yes|no),\s*(.*)$/i;

/**
 * The index into `menu` of the row that is a text field Collie reads but never types into, or -1.
 *
 *  - `select` (AskUserQuestion): the "Type something." row, see {@link freeTextRowIndex}.
 *  - `permission`: an amend note. Row 1 of a permission dialog is always a bare "Yes" and its last
 *    row a bare "No" (or WebFetch's "(esc)" row), so a first row reading "Yes, …" or a last row
 *    reading "No, …" is the note: its placeholder, or the words someone typed after the comma. When
 *    both rows hold one, the row with the pointer wins, else the first.
 */
function inputRowAt(texts: string[], menu: readonly OptionRow[], family: PromptFamily, optEnd: number): number {
    if (family === "select")
        return freeTextRowIndex(texts, menu);
    if (family !== "permission" || menu.length < 2)
        return -1;
    const last = menu.length - 1;
    const candidates: number[] = [];
    if (/^yes,/i.test(menu[0]!.label))
        candidates.push(0);
    // The WHOLE last label, continuation rows included: on a narrow pane the reject row's "(esc)" wraps
    // onto a row of its own, and its first row alone would read like the amend placeholder.
    const tail = [menu[last]!.label, ...continuationRows(texts, menu[last]!.index, optEnd)].join(" ");
    if (/^no,/i.test(tail) && !/\(esc\)\s*$/i.test(tail))
        candidates.push(last);
    const pointed = candidates.find((r) => POINTER_ROW.test(texts[menu[r]!.index]!));
    return pointed ?? candidates[0] ?? -1;
}

// THE OVERFLOW ROW. A permission dialog taller than the screen prints one row under its last option
// that says how many of its rows are hidden (`↑ 20 more lines`, field report 2026-11-25). It is the
// dialog's chrome, not the option's words: read as a wrapped label row it made the card say
// "No ↑ 20 more lines". Its shape is vendor data, the profile's `ask.overflowRow`. Claude Code's exact
// words are not confirmed by a capture, so the pattern matches the shape loosely (an arrow, a number,
// `more line(s)`); a row of any other shape stays part of the label, as before. The row stays in the
// signatures and the region: only the label and the description leave it out.
const OVERFLOW_ROW = new RegExp("^[↑↓]\\s*\\d+\\s+more\\s+lines?\\b", "u");

/** Whether a row under the LAST option is the dialog's overflow row (see OVERFLOW_ROW). */
function isOverflowRow(text: string): boolean {
    return OVERFLOW_ROW !== null && OVERFLOW_ROW.test(text.trim());
}

/** The non-blank rows under the LAST option row up to `end` (exclusive), trimmed: its wrapped label
 *  or its description, without the overflow row. A rule or another option row ends them. */
function continuationRows(texts: string[], row: number, end: number): string[] {
    const out: string[] = [];
    for (let i = row + 1; i < end; i++) {
        const t = texts[i]!;
        if (isRuleRow(texts, i) || parseOptionRow(t) !== null)
            break;
        if (!isBlank(t) && !isOverflowRow(t))
            out.push(t.trim());
    }
    return out;
}

/** Where `❯` stands relative to the answer field at `menu[field]`: on a row above it, on it, on a row
 *  below it (`Chat about this`), or on no menu row at all. */
function answerPointer(texts: string[], menu: readonly OptionRow[], field: number): AnswerFieldPointer {
    const pointed = menu.findIndex((row) => POINTER_ROW.test(texts[row.index]!));
    if (pointed < 0)
        return "none";
    if (pointed === field)
        return "on";
    return pointed < field ? "above" : "below";
}

/** What an input row's field holds: `""` while it shows a placeholder, else the typed words, rejoined
 *  across the rows they wrapped or broke onto. An amend note's words follow its "Yes, " / "No, ". */
function inputRowValue(label: string, continuation: string[], family: PromptFamily): string {
    if (isFreeTextLabel(label) || AMEND_PLACEHOLDER.test(label))
        return "";
    const head = family === "permission" ? (AMEND_ROW.exec(label)?.[2] ?? label) : label;
    return [head, ...continuation].join(" ").trim();
}

/** Whether a `❯` sits on one of the numbered rows of the menu that ends at row `lastOpt`. */
function pointerOnOptionRows(texts: string[], lastOpt: number): boolean {
    for (let i = lastOpt, seen = 0; i >= 0 && seen < OPTION_SCAN_WINDOW; i--, seen++) {
        const row = parseOptionRow(texts[i]!);
        if (row !== null && POINTER_ROW.test(texts[i]!))
            return true;
        if (row !== null && row.n === 1)
            return false;
    }
    return false;
}

/**
 * Whether the tail at `last` (the last non-blank row) is a permission dialog that prints NO footer:
 * Claude Code 2.1.283's WebFetch dialog ends on its last option row. The row may be wrapped, so the
 * last option row sits within a couple of rows of the end with only deeper-indented continuation
 * rows under it, and the dialog's own words must be on screen (`namesPermissionDialog`).
 */
function footerlessEnd(texts: string[], last: number): boolean {
    for (let i = last, seen = 0; i >= 0 && seen < MAX_FOOTER_GAP; i--, seen++) {
        const row = parseOptionRow(texts[i]!);
        if (row === null)
            continue;
        const column = texts[i]!.search(/\d/);
        for (let j = i + 1; j <= last; j++) {
            if (isBlank(texts[j]!) || texts[j]!.search(/\S/) <= column)
                return false;
        }
        // With no footer there is no tail anchor, so the dialog must show it is LIVE: Claude paints the
        // `❯` pointer on one of its rows. The same words printed as plain output (`claude -p`, a
        // transcript) carry no pointer and claim nothing.
        if (!pointerOnOptionRows(texts, i))
            return false;
        return namesPermissionDialog(texts);
    }
    return false;
}

// The plan-approval input row's own hint sub-line. Claude emits it from a STATIC `description` field,
// so it survives the one thing the label does not: the moment the user types, the label stops being
// the placeholder and becomes their words, `isFreeTextLabel` stops matching, and the row would
// otherwise be up-levelled into a live button carrying someone's half-written sentence. The hint is
// what identifies the row in BOTH the empty and typed states.
//
// Matched against the sub-lines INDIVIDUALLY, not their join: a long value WRAPS onto continuation
// lines that land in the same block ABOVE the hint (measured — see MAX_FEEDBACK_WRAP), so a test anchored
// at the start of the joined text stops matching the moment anyone writes more than a row's worth.
const FREE_TEXT_HINT = /^shift\+tab to approve with this feedback\b/i;

// The hint's opening words, when the rest of it wrapped onto the next row.
const FREE_TEXT_HINT_HEAD = /^shift\+tab to approve\b/i;

/** Whether the hint starts at `rows[k]`: whole on that row, or, at 40 columns, broken across it and
 *  the next ("shift+tab to approve with this" / "feedback", Claude Code 2.1.291). */
function isFreeTextHintAt(rows: readonly string[], k: number): boolean {
    const row = rows[k]!;
    if (FREE_TEXT_HINT.test(row))
        return true;
    const next = rows[k + 1];
    return next !== undefined && FREE_TEXT_HINT_HEAD.test(row) && FREE_TEXT_HINT.test(`${row} ${next}`);
}

function hintIndex(desc: string[]): number {
    return desc.findIndex((_, k) => isFreeTextHintAt(desc, k));
}

// How many wrapped continuation lines the input row may add before the dialog stops being read at
// all. The row is not a scrolling window: Claude re-flows the whole value across as many lines as it
// needs (measured on 2.1.233 — a 355-character value rendered as three), pushing the footer away from
// the options. Without this allowance MAX_FOOTER_GAP rejects the screen and the dialog vanishes from
// the phone entirely — which is what happened before this was understood. Only ever granted to a
// block that carries the hint above, so no other dialog's footer bound is loosened.
// FEEDBACK_MAX_LENGTH (lib/prompt-action.ts) is sized to stay inside this on a narrow pane.
const MAX_FEEDBACK_WRAP = 4;

// The `❯` pointer as a LEADING glyph on a row (see multi-select.ts's `pointerAt`, same shape).
const POINTER_ROW = /^\s*❯/;

// ── A POINTED, UNNUMBERED LIST (ADR 0055) ────────────────────────────────────────────────────────
// Claude Code 2.1.278 prints the folder-trust prompt's rows with NO numbers at all:
//
//    ❯ No, exit
//      Yes, I trust this folder
//
//    Enter to confirm · Esc to cancel
//
// There is no digit on screen, so none may be synthesised (.adr/0009). What the screen DOES name is
// the pointer and the commit key, and that is enough: a tap is the arrow walk from the pointed row
// to the target row, then the `Enter` the footer named — the ADR 0054 idea (a tap is the delta the
// highlight implies, plus the commit key) applied to a list instead of a scale.
//
// A pointed row carries the glyph; a sibling row indents exactly past it ("❯ " is two cells wide), so
// the two columns are fixed by whichever row is met first and every other row must sit on one of
// them. That pair of columns is the whole discriminator — it is what stops the paragraph above the
// options (indented one cell on this screen) from being read as a third option.
const POINTED_ROW = /^(\s*)❯\s+(\S.*)$/;

const PLAIN_ROW = /^(\s+)(\S.*)$/;

/** The width of the pointer column, `"❯ "` — how far a sibling row indents past a pointed one. */
const POINTER_COLUMN = 2;

interface PointedRow {
    index: number;
    label: string;
    pointed: boolean;
}

/**
 * The block of consecutive option rows directly above `fi`, read bottom-up, or null when the tail
 * isn't one. Blank rows between them are tolerated; a NUMBERED row anywhere in the block hands the
 * screen back to the numbered grammar, which owns that shape and its digit recipe.
 */
function collectPointedRows(texts: string[], fi: number): PointedRow[] | null {
    const rows: PointedRow[] = [];
    let pointerIndent = -1;
    for (let i = fi - 1, floor = Math.max(0, fi - OPTION_SCAN_WINDOW); i >= floor; i--) {
        const text = texts[i]!;
        if (isBlank(text))
            continue;
        if (parseOptionRow(text))
            return null; // numbered: not this shape
        const pointed = POINTED_ROW.exec(text);
        const plain = pointed ? null : PLAIN_ROW.exec(text);
        const m = pointed ?? plain;
        if (!m)
            break;
        const indent = m[1]!.length;
        if (pointerIndent < 0) {
            // The first row met fixes both columns. A plain row sits one pointer-column to the right.
            pointerIndent = pointed ? indent : indent - POINTER_COLUMN;
            if (pointerIndent < 0)
                return null;
        }
        if (indent !== pointerIndent + (pointed ? 0 : POINTER_COLUMN))
            break;
        rows.push({ index: i, label: m[2]!.trim(), pointed: pointed !== null });
    }
    return rows.toReversed(); // collected bottom-up; callers want screen order
}

// How many display rows a typed AskUserQuestion answer may wrap onto. That field is not the last row
// (`Chat about this` follows it), so its wrap never pushes the footer away from the options; it pushes
// the FIRST options away from the footer instead (a 2834-character answer is 21 rows on a 153-column
// pane, Claude Code 2.1.306). The option scans of this grammar, the wizard and the multi-select add it
// to their window, and lib/answer-field.ts refuses an answer that would wrap past it before it types.
export const MAX_ANSWER_WRAP = 24;

// Options live within a couple dozen lines of the footer, plus the rows an answer may wrap onto;
// scanning a bounded window keeps a stray "N." far up in scrollback history from ever being mistaken
// for a menu row. The wizard and multi-select grammars scan the same window, and lib/answer-field.ts
// keeps a typed answer's dialog inside it.
export const OPTION_SCAN_WINDOW = 24 + MAX_ANSWER_WRAP;

// The footer must sit right below the last option — at most a hint sub-line + a blank between them.
const MAX_FOOTER_GAP = 3;

// The question sits above the first option, and wraps to as many rows as it needs at a narrow width.
// The dialog's top rule is what keeps the upward search out of unrelated history; this count only
// bounds the walk (the wizard grammar's REVIEW_SCAN_WINDOW, the same 48 rows).
const QUESTION_SCAN_LIMIT = 48;

/**
 * The full detection result buildBlocks needs: the model PLUS `startLine`, the first row of the
 * region [`startLine` … tail] the renderer replaces with the card. That is the dialog's own top edge
 * when one is in reach (see {@link dialogSubject}): the card then shows the subject and the question
 * itself, and the raw mirror above it ends before the edge, so nothing is shown twice. Without an
 * edge it is the first option row, and the question and preamble stay raw, as they always did.
 */
export interface PromptRegion {
    model: PromptModel;
    startLine: number;
}

// ── THE DIALOG'S SUBJECT ─────────────────────────────────────────────────────────────────────────
// What a dialog asks about sits between its top edge and its question: the header
// (`Bash command · from the general-purpose agent`), a one-line description, the command or diff,
// a warning. The card used to leave all of it in the raw mirror above the buttons, which stopped
// being on screen once the card docked above the belt (ADR 0059) and the journal-based Chat view
// replaced the mirror; a subagent's permission has no journal step either, so the phone showed
// "Yes / No" and nothing else (captured on Claude Code 2.1.291,
// fixtures/panes/claude--v2291-permission-bash-subagent.txt).
//
// The edge is the dialog's own: the nearest `─` rule above the question, inside REGION_SCAN_WINDOW,
// the bound the region-top scan (region-top.ts) takes for the same glyphs. A dashed `╌` rule is not
// an edge: Claude draws it INSIDE the dialog, around the command and around a warning, and drops it
// from the subject. The rows inside a `╌` fence count as one row against that bound (see `fenceTop`).
/** A row of DASHED rule glyphs only: the separators Claude draws inside a dialog. */
const DASHED_RULE = /^[╌╍┄┅┈┉\s]+$/u;

function isDashedRule(text: string): boolean {
    return isHorizontalRule(text) && DASHED_RULE.test(text);
}

// The 2.1.285 stock tip a permission dialog prints under its header, wrapped at a narrow width:
//   `Tip: auto mode handles these prompts for you — choose "switch to auto mode"` / `below`.
// Advice about Collie's neighbour, not about the request, so it is not subject.
const AUTO_MODE_TIP = /^tip: auto mode handles these prompts\b/i;

const TIP_END = /\bbelow\.?$/i;

/** How many rows the tip may wrap onto under its first row. Two at 40 columns; one at 50. */
const MAX_TIP_WRAP = 3;

// A row's `│` gutter, after the dialog's indent: the same shape as QUESTION_GUTTER (markers.ts).
const SUBJECT_GUTTER = /^│\s?/;

// AskUserQuestion draws a stepper chip under its edge: `☐ Color Theme` for a single question, the
// ←/→ strip of `isMultiStepHeader` for a wizard. It is navigation, not subject, and it is the first
// row of that dialog, so it also vouches for the edge above it.
const STEPPER_CHIP = /^[←→\s]*[☐☒☑✔✅]\s/u;

function isStepperRow(text: string): boolean {
    return isMultiStepHeader(text) || STEPPER_CHIP.test(text);
}

/** True when the row's first painted segment (whitespace segments skipped) is bold. */
function startsBold(line: StyledLine): boolean {
    const first = line.segments.find((s) => s.text.trim() !== "");
    return first?.bold === true;
}

// THE TITLE ON A READ WITH NO STYLING (herdr-core's `terminal.read`, M78 spec 09). The bold test
// below stands for one text fact, and only when `readIsUnstyled` holds for the whole screen: the row
// is a dialog TITLE by its shape. Derived from the 31 captured title rows of the corpus (every
// permission and trust fixture whose edge `opensDialog` vouches for, the two core captures included):
//   `Bash command`, `Create file`, `Edit file`, `Fetch`, `Accessing workspace:`, each maybe followed
//   by ` · from the general-purpose agent` (a subagent's request; at 40 columns the title wraps to
//   `Bash       · from the general-purpose` / `command    agent`).
// Claude Code's other tool titles not yet captured (`Read file`, `Web fetch`, `Tool use`) are listed
// by name too, and any other title must keep the shape those share: one to three words,
// a capital first letter, no sentence end, short, with a body row under it before the question. A
// transcript row under a stray rule is prose (`A plain prose row that is not a dialog header`) or
// carries a marker (`●`, `⎿`, `❯`), and is none of these. A styled read keeps the bold test alone.
// The ask form of Claude Code 2.1.339 (ASK_FORM_HEADER) heads a question that is its own subject:
// `Ask · Fruit`, a blank row, then the question, so it needs no body row. Its `·` keeps it out of the
// generic shape, and a plain read without it found no edge, so a pick-one card on herdr-core offered
// no option (`claude--v2-1-339-core-select-one--w200.txt`).
const KNOWN_TITLE = /^(?:Bash command|Create file|Edit file|Read file|Fetch|Web fetch|Tool use|Accessing workspace:)$/i;

/** A subagent's request: the title, then `· from <agent>`, maybe cut short at a narrow width. */
const FROM_AGENT_TITLE = /^[A-Z][\w ]{0,30}?\s+· from\b/u;

/** The generic title: one to three words, a capital first letter, no sentence end, a colon allowed. */
const GENERIC_TITLE = /^[A-Z][A-Za-z]*(?: [A-Za-z][A-Za-z-]*){0,2}:?$/;

/** The longest generic title: `Accessing workspace:` is 20; a sentence of prose is longer. */
const MAX_GENERIC_TITLE = 32;

/** Whether `texts[at]` is a dialog title by its text alone (a read with no styling; see above). */
function isPlainTitle(texts: string[], at: number, questionAt: number): boolean {
    const t = texts[at]!.trim();
    if (KNOWN_TITLE.test(t) || FROM_AGENT_TITLE.test(t))
        return true;
    if (t.length > MAX_GENERIC_TITLE)
        return false;
    if (ASK_FORM_HEADER.test(t))
        return true;
    if (!GENERIC_TITLE.test(t))
        return false;
    // A title heads a body: at least one row between it and the question.
    for (let i = at + 1; i < questionAt; i++)
        if (!isBlank(texts[i]!))
            return true;
    return false;
}

/**
 * Does the first row under a candidate edge look like a dialog's own first row? A stray transcript
 * rule (a markdown divider, a tool-result rule) is followed by prose, which is none of these: a bold
 * header (`Bash command`, `Create file`, `Fetch`, `Accessing workspace:`), a stepper row, or a row in
 * the dialog's `│` gutter. On a read with no styling at all, a header is told by its text shape
 * instead of its bold (`isPlainTitle`). No row at all (the question sits right under the edge) is not
 * evidence against it: the card then takes only the rule. The stub a wrapped edge leaves under itself
 * (`isRuleRow`: a theme's gutter beside the dialog makes Claude Code's full-width rule overflow) is
 * part of the edge, not the dialog's first row.
 */
function opensDialog(lines: StyledLine[], texts: string[], edge: number, questionAt: number): boolean {
    for (let i = edge + 1; i < questionAt; i++) {
        const t = texts[i]!;
        if (isBlank(t) || isRuleRow(texts, i))
            continue;
        if (startsBold(lines[i]!) || isStepperRow(t) || /^\s*│/.test(t))
            return true;
        return readIsUnstyled(lines) && isPlainTitle(texts, i, questionAt);
    }
    return true;
}

/** The row from character `from` on, every segment's style kept. */
function sliceLine(line: StyledLine, from: number): PromptSubjectLine {
    const segments: AnsiSegment[] = [];
    let pos = 0;
    for (const s of line.segments) {
        const end = pos + s.text.length;
        if (end > from && s.text.length > 0)
            segments.push(pos >= from ? s : { ...s, text: s.text.slice(from - pos) });
        pos = end;
    }
    return { segments };
}

// A `╌` FENCE: the dashed rule Claude draws above a dialog's command and the one below it. The rows
// between them are the command, so they belong to the dialog and do not count against
// REGION_SCAN_WINDOW. A tall command put the edge out of reach: a background agent's 26-row script on
// Claude Code 2.1.303 (2026-10-19, fixtures/panes/claude--v2303-permission-bash-bg-agent-rm--w160.txt)
// sat 33 rows under its edge, the card had no subject, and the ask had no region, so every tap was
// refused. A fence is at most the rows one read holds (the bridge reads 120), and a `─` rule inside
// it means it is not one: the scan then counts every row, as before.
const MAX_FENCE_ROWS = 120;

/** The row of the `╌` rule that opens the fence closed by the `╌` rule at `bottom`, or -1. */
function fenceTop(texts: string[], bottom: number): number {
    for (let i = bottom - 1; i >= 0 && bottom - i <= MAX_FENCE_ROWS + 1; i--) {
        const t = texts[i]!;
        if (isDashedRule(t))
            return i;
        if (isHorizontalRule(t))
            return -1;
    }
    return -1;
}

/** The nearest `─` edge above `questionAt` within REGION_SCAN_WINDOW, a fenced command counted as one row, or -1. */
function dialogEdge(texts: string[], questionAt: number): number {
    for (let i = questionAt - 1, seen = 0; i >= 0 && seen < REGION_SCAN_WINDOW; i--, seen++) {
        const t = texts[i]!;
        if (isDashedRule(t)) {
            const top = fenceTop(texts, i);
            if (top >= 0)
                i = top;
            continue;
        }
        if (isHorizontalRule(t))
            return i;
    }
    return -1;
}

/**
 * The dialog's top edge and its SUBJECT, the rows [`edge` + 1 … `questionAt` − 1] with the chrome
 * removed and the styles kept (see {@link subjectRows}), or null when no edge is in reach or the edge
 * is not the dialog's own (see {@link opensDialog}). `subject` is undefined when nothing is left.
 */
function dialogSubject(lines: StyledLine[], texts: string[], questionAt: number): {
    edge: number;
    subject: PromptSubjectLine[] | undefined;
} | null {
    const edge = dialogEdge(texts, questionAt);
    if (edge < 0 || !opensDialog(lines, texts, edge, questionAt))
        return null;
    return { edge, subject: subjectRows(lines, texts, edge + 1, questionAt) };
}

/**
 * The subject rows [`from` … `questionAt` − 1], chrome removed, styles kept. Removed: dashed rules,
 * stepper chips, the auto-mode tip and its wrapped rows, the dialog's own indent (the smallest indent
 * among the rows), and a leading `│` gutter plus one space. Leading and trailing blank rows are
 * trimmed and a run of blank rows is one. Undefined when nothing is left.
 *
 * The WARNING rows carry `tone: "warning"`: the `│`-guttered rows under the LAST `╌` rule above the
 * question. Claude Code draws a `╌` rule above and below the command and puts a warning under the
 * lower one ("Dangerous rm operation …", 2.1.29x to 2.1.322); with no warning the question follows
 * the lower rule directly. A command's own rows sit ABOVE that rule, so a subagent's guttered
 * command is never marked.
 */
function subjectRows(lines: StyledLine[], texts: string[], from: number, questionAt: number): PromptSubjectLine[] | undefined {
    const kept: number[] = [];
    let lastDashed = -1;
    for (let i = from; i < questionAt; i++) {
        const t = texts[i]!;
        if (isDashedRule(t))
            lastDashed = i;
        if (isDashedRule(t) || isRuleRow(texts, i) || isStepperRow(t))
            continue;
        if (AUTO_MODE_TIP.test(t.trim())) {
            let tip = t.trim();
            for (let k = 0; k < MAX_TIP_WRAP && !TIP_END.test(tip) && i + 1 < questionAt && !isBlank(texts[i + 1]!); k++) {
                i++;
                tip = texts[i]!.trim();
            }
            continue;
        }
        kept.push(i);
    }
    const nonBlank = kept.filter((i) => !isBlank(texts[i]!));
    if (nonBlank.length === 0)
        return undefined;
    const indent = Math.min(...nonBlank.map((i) => texts[i]!.search(/\S/)));
    const subject: PromptSubjectLine[] = [];
    let pendingBlank = false;
    for (const i of kept) {
        if (isBlank(texts[i]!)) {
            // A blank row is kept only between two rows, and a run of them is one.
            pendingBlank = subject.length > 0;
            continue;
        }
        const gutter = SUBJECT_GUTTER.exec(texts[i]!.slice(indent))?.[0].length ?? 0;
        if (pendingBlank)
            subject.push({ segments: [] });
        pendingBlank = false;
        const row = sliceLine(lines[i]!, indent + gutter);
        if (lastDashed >= 0 && i > lastDashed && gutter > 0)
            row.tone = "warning";
        subject.push(row);
    }
    return subject;
}

// ── A DIALOG TALLER THAN THE SCREEN ──────────────────────────────────────────────────────────────
// Claude Code runs on the alt screen, so the read is the visible grid and nothing above it
// (HERDR_API.md, `pane.read`). A command taller than the pane pushes the dialog's top edge, its
// header and the start of the command off the screen: 2026-11-12 on 2.1.322, a subagent's 100-row
// heredoc on a 61-row pane put on screen only the command's last rows, the `╌` rule, the warning
// "Dangerous rm operation not ruled out …" and the question, and the card read "Yes / No" alone
// (fixtures/panes/claude--v2322-permission-bash-cut-top--w160.txt, constructed). The dialog is the
// tail of the screen, so with its edge off the screen EVERY row above its question is the dialog's
// own. The card shows those rows and says the start is above the screen.
/**
 * Whether the permission dialog whose question is at `questionAt` starts ABOVE the read: no `─` rule
 * from the question up to row 0, and the rows on the way are the dialog's own, shown by a `╌` rule
 * (drawn only inside a dialog) or a `│` gutter row, or there are none at all (the question is the
 * first thing on the screen). A `─` rule anywhere on the way is an edge the scan did not take, and a
 * read with only unmarked rows above the question claims nothing: the subject stays absent, as before.
 */
function startsAboveRead(texts: string[], questionAt: number): boolean {
    let marked = false;
    let rows = 0;
    for (let i = questionAt - 1; i >= 0; i--) {
        const t = texts[i]!;
        if (isBlank(t))
            continue;
        rows++;
        if (isDashedRule(t)) {
            marked = true;
            continue;
        }
        if (isRuleRow(texts, i))
            return false;
        if (/^\s*│/.test(t))
            marked = true;
    }
    return marked || rows === 0;
}

/** The subject of a permission dialog that starts above the read: every row from row 0 to the question. */
function cutSubject(lines: StyledLine[], texts: string[], questionAt: number, family: PromptFamily): {
    subject: PromptSubjectLine[] | undefined;
} | null {
    if (family !== "permission" || !startsAboveRead(texts, questionAt))
        return null;
    return { subject: subjectRows(lines, texts, 0, questionAt) };
}

// A permission that answers itself on a timer prints a countdown inside the dialog and redraws it every
// second (countdown.ts). The ask id holds the dialog's OWN countdown still, and the binding leaves it
// out; a sentence that only reads like it (inside a command, a second one, one in another place)
// stays in both, so its clock changes the ask and refuses the tap.
/** The dialog's own countdown ({@link ownCountdown}) in the rows from `edge` to the footer `fi`. */
function countdownOf(texts: string[], edge: number, questionAt: number, fi: number) {
    return ownCountdown(texts.slice(edge, fi + 1), questionAt - edge);
}

/**
 * The dialog block alone, from its edge to the footer, for the bridge's ask id, with its own
 * self-answer countdown held still. Null with no edge.
 */
function askRegionOf(texts: string[], framed: {
    edge: number;
} | null, questionAt: number, fi: number): string | null {
    if (framed === null)
        return null;
    const region = regionSignature(texts, framed.edge, fi);
    const clock = countdownOf(texts, framed.edge, questionAt, fi);
    if (clock === null)
        return region;
    return region.slice(0, clock.index) + STEADY_CLOCK + region.slice(clock.index + clock.length);
}

/**
 * Whether the dialog's own rows, from its edge to the question, hold what it asks about: a subject
 * under the edge (a header, a command, a file, a diff), or a question that is its own subject (the
 * `☐` chip or the stepper of AskUserQuestion right under the edge, the question and the options all
 * inside). A rule right above the question with nothing under it proves no frame: the plan approval
 * paints its plan ABOVE that rule, and a revised plan in the same file has the same rows under it.
 */
function holdsItsSubject(texts: string[], framed: {
    edge: number;
    subject: PromptSubjectLine[] | undefined;
} | null, questionAt: number): boolean {
    if (framed === null)
        return false;
    if (framed.subject !== undefined)
        return true;
    for (let i = framed.edge + 1; i < questionAt; i++) {
        const t = texts[i]!;
        if (isBlank(t) || isRuleRow(texts, i))
            continue;
        return isStepperRow(t) || SINGLE_SELECT_CHIP.test(t);
    }
    return false;
}

/**
 * The same rows as {@link askRegionOf}, literal (`PromptModel.bindRegion`): what a guarded key tap binds
 * to, and what tells `promptsEqual` and the ask id that the dialog's own rows hold its subject.
 * Undefined when they do not ({@link holdsItsSubject}): those bind and compare `signature`, lookback
 * included, as before.
 *
 * The dialog's own self-answer countdown (countdown.ts `ownCountdown`) redraws every second, and the
 * bridge's prompt binding compares literal text. With one in the rows, the binding is two parts
 * (`bindParts`): the rows from the edge to the row before the sentence (the subject), and the rows
 * after it to the footer (`bindRegion`). The sentence's rows hold nothing else and are left out whole;
 * the bridge checks that the rows between the parts are one countdown sentence and nothing else, and
 * every other row of the dialog literally, at the moment of the key. The phone compares the whole
 * dialog by `askRegion`, the clock held still. Any sentence that is not the dialog's own countdown is
 * bound as literal text with the rest.
 */
function bindingOf(texts: string[], framed: {
    edge: number;
    subject: PromptSubjectLine[] | undefined;
} | null, questionAt: number, fi: number): {
    region: string;
    parts?: string[];
} | undefined {
    if (framed === null || !holdsItsSubject(texts, framed, questionAt))
        return undefined;
    const rows = texts.slice(framed.edge, fi + 1);
    const joined = rows.join("\n");
    const clock = countdownOf(texts, framed.edge, questionAt, fi);
    if (clock === null)
        return { region: joined };
    const head = rows.slice(0, clock.firstRow).join("\n");
    // No row above the sentence to check: bind the whole rows, clock included, so a moved clock refuses
    // the tap instead of leaving the subject unchecked.
    if (head.trim().length === 0)
        return { region: joined };
    const region = rows.slice(clock.lastRow + 1).join("\n");
    return { region, parts: [head, region] };
}

/** Where a dialog's `signature` starts: the lookback window, or the dialog's edge when that is higher. */
function signatureFrom(firstOpt: number, framed: {
    edge: number;
} | null): number {
    const lookback = firstOpt - SIGNATURE_LOOKBACK;
    return framed ? Math.min(lookback, framed.edge) : lookback;
}

/** A single-question dialog's chip row (`☐ Ship it`), the first row under the rule. Shared with preview-select. */
export const SINGLE_SELECT_CHIP = /^\s*☐\s+\S/u;

/**
 * The nearest line above `firstOpt` carrying a "?", with its index — the dialog's question. The
 * search stops at a horizontal rule so it can't cross out of the dialog, and is bounded by
 * QUESTION_SCAN_LIMIT so it can't wander into unrelated history. Every permission, plan and trust
 * dialog's prompt carries a "?", and that mark is part of what keeps ordinary output from passing
 * as one. The one exception is a `select` whose first row under the rule is the single-question
 * chip (`☐ Ship it`): that is AskUserQuestion, whose question text the model writes, with or
 * without a "?", so its question is taken by position (see {@link questionUnderChip}). Null when
 * there is none, which is a bail.
 */
function findQuestion(texts: string[], firstOpt: number, family: PromptFamily): {
    question: string;
    questionAt: number;
} | null {
    let questionMarkAt = -1;
    for (let i = firstOpt - 1, seen = 0; i >= 0 && seen < QUESTION_SCAN_LIMIT; i--, seen++) {
        const t = texts[i]!;
        if (isRuleRow(texts, i)) {
            if (family === "select") {
                const chip = singleSelectChipUnderRule(texts, i, firstOpt);
                if (chip >= 0)
                    return questionUnderChip(texts, chip, firstOpt);
            }
            break;
        }
        if (questionMarkAt < 0 && hasQuestionMark(t))
            questionMarkAt = i;
    }
    return questionMarkAt >= 0 ? questionParagraph(texts, questionMarkAt, firstOpt) : null;
}

/** The row index of the single-question `☐ <label>` chip directly under `rule`, or -1. */
function singleSelectChipUnderRule(texts: string[], rule: number, firstOpt: number): number {
    let chip = rule + 1;
    while (chip < firstOpt && isBlank(texts[chip]!))
        chip++;
    if (chip >= firstOpt || isMultiStepHeader(texts[chip]!) || !SINGLE_SELECT_CHIP.test(texts[chip]!))
        return -1;
    return chip;
}

/**
 * AskUserQuestion's question by position, the way the wizard grammar reads it: every non-blank row
 * between the single-question chip at `chip` and the first option, without the `│` gutter, joined
 * (skipping a bare `│` paragraph-break row where `questionRowText` is empty).
 */
function questionUnderChip(texts: string[], chip: number, firstOpt: number): {
    question: string;
    questionAt: number;
} | null {
    const parts: string[] = [];
    let questionAt = -1;
    for (let i = chip + 1; i < firstOpt; i++) {
        if (isBlank(texts[i]!))
            continue;
        const text = questionRowText(texts[i]!);
        if (text === "")
            continue;
        if (questionAt < 0)
            questionAt = i;
        parts.push(text);
    }
    if (parts.length === 0 || questionAt < 0)
        return null;
    return { question: parts.join(" "), questionAt };
}

/** A row's lead-in: its indent plus the `│` gutter when it has one. Rows of one paragraph share it. */
function questionIndent(text: string): string {
    return /^\s*(?:│)?/.exec(text)?.[0] ?? "";
}

// How many rows a question paragraph may span. A 25-word question wraps to three rows at 50 columns;
// the folder-trust paragraph to five.
const MAX_QUESTION_ROWS = 6;

/**
 * The whole question around its "?" row. A question that wraps, or that the agent wrote on two lines,
 * is one paragraph: the rows directly above and below the "?" row that share its indent and its `│`
 * gutter, up to a blank row, a rule, a stepper header or an option row. Taking only the "?" row kept
 * the last line of a wrapped question, or the middle one of the folder-trust paragraph at 50 columns.
 * `questionAt` is the paragraph's FIRST row, where the core signature starts.
 */
function questionParagraph(texts: string[], at: number, firstOpt: number) {
    const own = questionIndent(texts[at]!);
    const belongs = (i: number) => {
        const t = texts[i]!;
        return (!isBlank(t) &&
            !isRuleRow(texts, i) &&
            !isMultiStepHeader(t) &&
            parseOptionRow(t) === null &&
            questionIndent(t) === own);
    };
    let top = at;
    while (top > 0 && at - top + 1 < MAX_QUESTION_ROWS && belongs(top - 1))
        top--;
    let bottom = at;
    while (bottom + 1 < firstOpt && bottom - top + 1 < MAX_QUESTION_ROWS && belongs(bottom + 1))
        bottom++;
    const question = texts.slice(top, bottom + 1).map(questionRowText).join(" ");
    return { question, questionAt: top };
}

/**
 * The POINTED, unnumbered folder-trust prompt (ADR 0055): two or more consecutive option rows above
 * the footer, exactly one of them carrying the `❯`, none numbered. Lifted as the same
 * `prompt-select` block the numbered shape lifts as, one option per row in SCREEN order, each
 * option's `keys` the arrow walk from the pointed row plus the `Enter` the footer named.
 *
 * `family` is passed in rather than re-derived: reaching here means `classifyFooter` already claimed
 * `trust`, which it only does when `namesTrustDialog` finds this dialog's own words on screen. Strip
 * those words and nothing is lifted at all — the fail-closed contract, unchanged.
 */
function detectPointedTrust(lines: StyledLine[], texts: string[], fi: number, family: PromptFamily): PromptRegion | null {
    const rows = collectPointedRows(texts, fi);
    if (!rows || rows.length < 2)
        return null;
    // Exactly one pointer: none means we cannot know where a walk starts, two means we are not
    // looking at one list. Either way the arrow count would be a guess, so bail to the raw mirror.
    const pointedAt = rows.findIndex((r) => r.pointed);
    if (pointedAt < 0 || rows.filter((r) => r.pointed).length !== 1)
        return null;
    // Same tail bound the numbered shape takes: the rows must sit against the footer.
    if (fi - rows[rows.length - 1]!.index > MAX_FOOTER_GAP)
        return null;
    const firstOpt = rows[0]!.index;
    const found = findQuestion(texts, firstOpt, family);
    if (!found)
        return null;
    const framed = dialogSubject(lines, texts, found.questionAt);
    const options: PromptOption[] = [];
    for (const [i, row] of rows.entries()) {
        const option: PromptOption = { label: row.label, keys: pointerWalk(pointedAt, i) };
        // The row the pointer stands on is the DEFAULT — on this dialog it is "No, exit", which quits
        // Claude — and `PromptOption` has no highlighted/default flag, so the BADGE carries it: the
        // pointed row shows the glyph the terminal marks it with, every other row shows the arrow its
        // tap starts with. Without this the card would read "Enter" against one row and "Down" against
        // another, which says nothing about which one is armed.
        if (row.pointed)
            option.keyLabel = "❯";
        options.push(option);
    }
    const model: PromptModel = {
        question: found.question,
        options,
        family,
        // The byte-faithful `signature` is what the COMMITTING comparator (promptsEqual) checks, and it
        // carries the `❯` column verbatim — so a pointer that moved between the render and the tap
        // refuses the tap, which this shape needs more than the numbered one did: the arrow COUNT is
        // measured from where the pointer was. `coreSignature` normalises the glyph away as ever, but
        // the walk is baked into every option's `keys`, which `promptsSameIdentity` compares too, so a
        // moved pointer is not the same dialog by either comparison.
        signature: regionSignature(texts, signatureFrom(firstOpt, framed), fi),
        coreSignature: coreRegionSignature(texts, found.questionAt, fi, new Set()),
        askRegion: askRegionOf(texts, framed, found.questionAt, fi),
    };
    const binding = bindingOf(texts, framed, found.questionAt, fi);
    if (binding !== undefined)
        model.bindRegion = binding.region;
    if (binding?.parts !== undefined)
        model.bindParts = binding.parts;
    if (framed?.subject)
        model.subject = framed.subject;
    return { model, startLine: framed?.edge ?? firstOpt };
}

/**
 * Detect a single-choice dialog at the tail of `lines`. Returns the model + its start line, or null
 * when the tail isn't a recognised menu. Pure; the caller owns pane access.
 */
export function detectPromptSelectRegion(lines: StyledLine[]): PromptRegion | null {
    const texts = lines.map(lineText);
    // 1. Footer = the last non-blank line; it MUST classify as a menu footer. This is the tail anchor
    //    — a menu that has scrolled up has non-menu output below it, so its footer isn't last and we
    //    bail here (the false-positive gate).
    let fi = texts.length - 1;
    while (fi >= 0 && isBlank(texts[fi]!))
        fi--;
    if (fi < 0)
        return null;
    let family = classifyFooter(texts[fi]!, texts);
    // The exclusive end of the option rows: the footer, or one past the last row of a dialog that
    // prints no footer at all (see footerlessEnd).
    let optEnd = fi;
    if (!family && footerlessEnd(texts, fi)) {
        family = "permission";
        optEnd = fi + 1;
    }
    if (!family)
        return null;
    // A select footer a narrow pane wrapped onto two rows (2.1.296 at 40 columns): the options end at
    // its FIRST row, so the footer's own rows are not read as the last option's description. `fi` stays
    // on the last row, so the region and its signatures cover the whole footer.
    if (family === "select")
        optEnd = selectFooterStart(texts, fi);
    // The plan footer under a custom CLAUDE_CONFIG_DIR: the plan file's path does not fit beside
    // "ctrl+g to edit in nano ·" and sits on the rows below it, one at 82 columns and two at 40. Those
    // rows are the footer too, so the options end at its lead row and are measured to it. `fi` stays on
    // the last row, so the region and its signatures are what they were.
    if (family === "plan") {
        const lead = planFooterLeadRow(texts);
        if (lead >= 0)
            optEnd = lead;
    }
    // 2. Numbered option rows just above the footer. The menu is the trailing 1,2,…,m run of them
    //    (see trailingMenuRows); scattered "N." lines from the dialog body sit above it and drop out.
    const from = Math.max(0, fi - OPTION_SCAN_WINDOW);
    const rows: OptionRow[] = [];
    for (let i = from; i < optEnd; i++) {
        const parsed = parseOptionRow(texts[i]!);
        if (parsed)
            rows.push({ index: i, n: parsed.n, label: parsed.label });
    }
    const menu = trailingMenuRows(rows);
    if (menu.length < 2) {
        // No numbered menu above the footer. The folder-trust prompt lost its numbers in Claude Code
        // 2.1.278 and now prints a POINTED list instead, which is walked with the arrows and confirmed
        // with Enter (ADR 0055). Only the trust family takes that path: `classifyFooter` already proved
        // the dialog's own words are on screen, so the looser row shape can't reach another screen.
        return family === "trust" ? detectPointedTrust(lines, texts, fi, family) : null;
    }
    // A menu numbered past 9 would need a two-key digit ("10"), which Herdr's send_keys rejects — so
    // up-levelling it into buttons would emit an unsendable keystroke plan. Real Claude menus are ≤6
    // options; bail to the raw mirror + keys pad rather than render a broken button. (menu is
    // 1..m consecutive by construction, so length > 9 == a row numbered ≥10.)
    if (menu.length > 9)
        return null;
    const firstOpt = menu[0]!.index;
    const lastOpt = menu[menu.length - 1]!.index;
    // The options must sit against the footer (only a hint sub-line / blank may separate them) — plus,
    // when the last row is the plan dialog's input, however many lines its value has wrapped onto.
    const belowMenu = texts.slice(lastOpt + 1, fi).map((t) => t.trim());
    const wrapAllowance = belowMenu.some((_, k) => isFreeTextHintAt(belowMenu, k)) ? MAX_FEEDBACK_WRAP : 0;
    if (optEnd - lastOpt > MAX_FOOTER_GAP + wrapAllowance)
        return null;
    // Bail on a MULTI-question AskUserQuestion (only the `select` family is ever multi-step). Its
    // stepper header ("☒ Focus area  ☐ Scope  ✔ Submit") means there are further questions we can't
    // see and can't answer with one digit+Enter — up-levelling only the first question would submit a
    // half-filled form. The wizard grammar (wizard.ts) runs FIRST in buildBlocks and claims this
    // dialog; the bail stays as its safety net (a missed wizard falls to raw + the keys pad). The
    // header sits just above the current question, within the option-scan window.
    if (family === "select") {
        const top = Math.max(0, firstOpt - QUESTION_SCAN_LIMIT);
        for (let i = top; i < fi; i++) {
            if (isMultiStepHeader(texts[i]!))
                return null;
        }
    }
    // 3. Question = the nearest line above the first option that contains "?", stopping at a rule so
    //    the search can't cross out of the dialog; or, for an AskUserQuestion with no "?", the rows
    //    under its single-question chip (findQuestion).
    const found = findQuestion(texts, firstOpt, family);
    if (!found)
        return null;
    const { question, questionAt } = found;
    // 4. Build the options, attaching any description continuation lines and dropping free-text rows.
    //    `keys` carries the option's ORIGINAL number, so pressing it still selects the right row even
    //    though free-text rows are omitted from the rendered buttons.
    const options: PromptOption[] = [];
    let feedback: PromptFeedback | undefined;
    // The input row plus every line its value wrapped onto — collapsed as one unit in coreSignature.
    const feedbackLines = new Set<number>();
    const inputRow = inputRowAt(texts, menu, family, optEnd);
    for (let r = 0; r < menu.length; r++) {
        const row = menu[r]!;
        const nextIdx = r + 1 < menu.length ? menu[r + 1]!.index : optEnd;
        const desc: string[] = [];
        const descAt: number[] = []; // where each sub-line sits, for the wrap collapse below
        for (let i = row.index + 1; i < nextIdx; i++) {
            const t = texts[i]!;
            if (isBlank(t) || isRuleRow(texts, i) || parseOptionRow(t))
                continue;
            if (r === menu.length - 1 && isOverflowRow(t))
                continue;
            desc.push(t.trim());
            descAt.push(i);
        }
        const description = desc.length ? desc.join(" ") : undefined;
        const hint = hintIndex(desc);
        // Free-text INPUT rows are answered by typing, not a keystroke, so they are never buttons. The
        // label alone is not enough to spot one: it is the placeholder only while the box is EMPTY.
        // Hence the description too — collected above this check for exactly that reason.
        const placeholder = isFreeTextLabel(row.label);
        // A row we MODEL, as opposed to merely drop, is one whose behaviour we have actually walked: the
        // plan dialog's input (`family === "plan"` plus the static `shift+tab to approve with this
        // feedback` sub-line), and the two fields `inputRowAt` finds. AskUserQuestion's field is the
        // `answer` purpose, typed into by its own recipe (lib/answer-field.ts, ADR 0113). A permission
        // dialog's amend note is `free-text`: `Enter` there approves or rejects with the note, so Collie
        // reads it and never types into it.
        const isPlanInput = family === "plan" && hint >= 0;
        if (r === inputRow && !isPlanInput) {
            // AskUserQuestion's "Type something." row, or a permission row with an amend note open (Tab on
            // Yes or No). Measured on Claude Code 2.1.283: with `❯` on it every digit is typed into the
            // field (`❯ 3. 1`), and once the pointer leaves, the typed words stay on the row. So it is
            // never a button; a focused field locks every other button and shows what it holds otherwise.
            for (const i of [row.index, ...descAt])
                feedbackLines.add(i);
            feedback = {
                key: String(row.n),
                focused: POINTER_ROW.test(texts[row.index]!),
                text: inputRowValue(row.label, desc, family),
                purpose: family === "select" ? "answer" : "free-text",
            };
            if (family === "select")
                feedback.pointer = answerPointer(texts, menu, inputRow);
            continue;
        }
        if (placeholder || isPlanInput) {
            if (!isPlanInput)
                continue;
            feedbackLines.add(row.index);
            for (const i of descAt.slice(0, hint))
                feedbackLines.add(i);
            feedback = {
                key: String(row.n),
                // `❯` on the row = the field has the keyboard. Measured on Claude Code 2.1.228: from that
                // state `send_keys ["3"]` leaves the plan unapproved and rewrites the row as `❯ 4. 3` — the
                // digit is typed as a character. The renderer locks every button on this (prompt-select-block
                // .tsx) and the action module refuses to send one (lib/prompt-action.ts); modelling it beats
                // dropping the whole dialog to raw, because the phone can then say WHY the buttons are dead
                // and the feedback flow's own mid-flight polls can see the focus they are waiting for.
                focused: POINTER_ROW.test(texts[row.index]!),
                // The placeholder means the box is EMPTY. (A user who types the placeholder's exact words
                // back into it reads as empty — the same blind spot the label match has always had, and the
                // cost is one prepended duplicate of their own sentence, not a wrong answer.)
                //
                // Otherwise the value is the row's label PLUS every continuation line above the hint, rejoined
                // with the single space the wrap seam consumed. Claude word-wraps, so this reconstructs the
                // value exactly; a hypothetical mid-word break would leave a spurious space, which the
                // feedback flow's read-back check then refuses — failing safe rather than submitting.
                text: placeholder ? "" : [row.label, ...desc.slice(0, hint)].join(" ").trim(),
            };
            continue;
        }
        // A permission row has no description line: what sits under it is the label, wrapped at a narrow
        // width ("Yes, and switch to auto mode · auto mode" / "handles these prompts for you").
        const wraps = family === "permission" && desc.length > 0;
        options.push({
            label: wraps ? [row.label, ...desc].join(" ") : row.label,
            description: wraps ? undefined : description,
            keys: family === "select" ? [String(row.n), "Enter"] : [String(row.n)],
        });
    }
    if (options.length === 0)
        return null;
    // The subject is display only for `coreSignature`, which it never touches. The byte-faithful
    // `signature` reaches up to the edge, so a subject row more than SIGNATURE_LOOKBACK rows above the
    // first option (a tall diff) is inside the identity the entry guard compares. The region the card
    // replaces grows up to the same edge so the raw mirror does not repeat it.
    const framed = dialogSubject(lines, texts, questionAt);
    const signature = regionSignature(texts, signatureFrom(firstOpt, framed), fi);
    const coreSignature = coreRegionSignature(texts, questionAt, fi, feedbackLines);
    const model: PromptModel = { question, options, family, feedback, signature, coreSignature, askRegion: askRegionOf(texts, framed, questionAt, fi) };
    // Expose the exact menu rows only when no editable field was dropped.
    if (family === "permission" && !feedback && menu.length === options.length)
        model.optionLines = menu.map(({ index }) => index);
    const binding = bindingOf(texts, framed, questionAt, fi);
    if (binding !== undefined)
        model.bindRegion = binding.region;
    if (binding?.parts !== undefined)
        model.bindParts = binding.parts;
    if (framed?.subject)
        model.subject = framed.subject;
    if (framed)
        return { model, startLine: framed.edge };
    // No edge in the read. When the dialog starts above it, the card still shows what IS on the screen
    // and says the rest is above. The ask keeps no region and the signature is unchanged, so a tap goes
    // the way it went before (askRegionOf). The region the card replaces is the whole read: every row
    // of it is the dialog's.
    const cut = cutSubject(lines, texts, questionAt, family);
    if (cut === null)
        return { model, startLine: firstOpt };
    if (cut.subject)
        model.subject = cut.subject;
    model.subjectCut = true;
    return { model, startLine: 0 };
}

export { type StyledLine, type PromptModel, lineText, isBlank, classifyFooter, namesPermissionDialog, selectFooterStart, planFooterLeadRow, type PromptFamily, isRuleRow, isMultiStepHeader, questionRowText, hasQuestionMark, type PromptSubjectLine, REGION_SCAN_WINDOW, isHorizontalRule, readIsUnstyled, ASK_FORM_HEADER, type AnsiSegment, type PromptOption, pointerWalk, ownCountdown, STEADY_CLOCK, type PromptFeedback, type AnswerFieldPointer };
