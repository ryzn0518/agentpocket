// Extracted from AltanS/collie (MIT), d7d7ca2. See licenses/collie-MIT.txt.
// The PROMPT-SELECT MODEL — the harness-NEUTRAL payload of a `prompt-select` Block.
//
// A single-choice dialog: a question, a list of options, and the family whose verified keystroke
// recipe each option's `keys` already encodes. Any adapter can produce one; the renderer
// (components/prompt-select-block.tsx) and the race guard (lib/prompt-action.ts → lib/dialog-guard.ts)
// are written against these types alone, never against a harness's internals.
//
// Types + the pure IDENTITY COMPARATOR, no detection and no harness conventions. Claude's reference
// detector is harness/claude/prompt-select.ts. This module imports nothing at runtime, so
// `lib/blocks.ts` can re-export it without a cycle. Its two imports are TYPES: a styled segment from
// `lib/ansi.ts` and a column range from `lib/column-range.ts`, leaves that import neither blocks.ts
// nor harness/, so not even a type-level cycle exists: {@link PromptSubjectLine} spells a
// StyledLine's shape over the first instead of importing StyledLine from blocks.ts.
import type { AnsiSegment } from "../ansi.ts";

import type { ColumnRange } from "../column-range.ts";

/**
 * One row of a dialog's SUBJECT ({@link PromptModel.subject}), styles kept. Structurally a
 * `StyledLine` (lib/blocks.ts), which is assignable to it and from it, spelled here so this module
 * need not import blocks.ts, which re-exports it.
 */
export interface PromptSubjectLine {
    segments: AnsiSegment[];
    /**
     * `warning` marks a row the dialog prints as a WARNING about the request, which the card draws in
     * the caution tone: Claude's `│`-guttered rows under the dialog's last `╌` rule, such as
     * "Dangerous rm operation not ruled out …". Absent on every other row. Display only.
     */
    tone?: "warning";
}

/** The single-choice dialog families a harness can report, discriminated by its footer hint bar.
 *  The family is what pins the keystroke recipe (digit-then-Enter vs digit alone), so it is part of
 *  the neutral contract even though today only Claude's footers are classified. */
export type PromptFamily = "select" | "permission" | "trust" | "plan";

/** One selectable option, up-levelled into a tappable button. */
export interface PromptOption {
    /** The visible option label (rendered as a React text node — the XSS boundary is unchanged). */
    label: string;
    /** Secondary descriptive line(s) the dialog supplies, joined with spaces. Absent when none. */
    description?: string;
    /**
     * The keys to send (in order) to choose this option, per the dialog family's verified recipe:
     * `select` needs the digit THEN `Enter` ("Enter to select"); `permission`/`trust`/`plan` confirm
     * on the digit ALONE (a trailing Enter there would leak into whatever renders next).
     * When an option carries its own `keys`, those win over the family's default choreography —
     * Codex question cards submit on the digit alone even though their family is `select`.
     */
    keys: string[];
    /**
     * What the option's badge shows when `keys[0]` is not the identifying key — e.g. Grok's parked
     * ask card sends `["Tab", "2"]` (Tab re-enters the card first) but the row is still "option 2".
     * Absent when `keys[0]` already is the badge.
     */
    keyLabel?: string;
    /**
     * The answer the harness echoes once the dialog closes on this option, as its adapter's
     * `answerEcho` reads it: omp 19's Ask box collapses to `✔ <label>` (omp/ask-form.ts). Present only
     * where the adapter reads that echo. The bridge then does not call a closed dialog answered when the
     * echo still names another answer at the end of its after read (bridge/surface/ask.ts, {@link echoNames}).
     * Absent keeps the generic rule:
     * the dialog closed or changed is the evidence.
     */
    echo?: string;
}

/**
 * Why the inline free-text row exists. Absent means Claude's plan-approval input. Collie types into
 * two purposes, each by its own recipe: `plan-change` and `answer`.
 *
 *   - `plan-change` — Claude's "Tell Claude what to change": the digit focuses the field, typing
 *     fills it, Enter denies the plan and hands the agent the text (PLAN_FEEDBACK_NOTES.md).
 *   - `answer` — Claude's AskUserQuestion `Type something.` field: typed into and submitted as the
 *     question's answer by `lib/answer-field.ts` (ADR 0113, ASK_FIELD_NOTES.md). Its digit focuses
 *     the field only while it is empty; on a filled field it submits the held text.
 *   - `free-text` — a text field Collie reads and does not type into: a permission dialog's amend
 *     note, or another harness's custom-answer row (Grok's `z`). Parsed so a focused row can lock
 *     the option buttons. Neither Claude recipe fits it (different key, different Enter,
 *     unmeasured caret/wrap).
 */
export type PromptFeedbackPurpose = "plan-change" | "answer" | "free-text";

/**
 * Where `❯` sits relative to an `answer` field, among the menu's rows: on a row above it, on the
 * field itself (`on`, exactly when `focused`), on a row below it (`Chat about this`), or nowhere.
 */
export type AnswerFieldPointer = "above" | "on" | "below" | "none";

/**
 * The dialog's inline free-text INPUT row, when it has one (Claude's plan approval: "Tell Claude
 * what to change"; Grok's ask card: `z`). It is never an option — it is answered by typing, and
 * its key only moves focus onto it. Modelled rather than merely dropped because both of its
 * variables change what every OTHER row's digit does, and the phone has to see that:
 *
 *   - `focused` — while `❯` sits on the row the field owns the keyboard, and the dialog routes every
 *     digit into it AS TEXT instead of answering. No button on this dialog can fire.
 *   - `text` — what the box holds. Empty (the row shows its placeholder) is the only state Collie
 *     will type into on a `plan-change` row: re-entering a non-empty field puts the caret at
 *     position 0, so our text would be PREPENDED to a sentence someone else is mid-way through writing.
 *
 * Claude's four states were measured a keystroke at a time against Claude Code 2.1.228 — see
 * `web/src/lib/grammar/PLAN_FEEDBACK_NOTES.md`, which is the ground truth for `plan-change`.
 */
export interface PromptFeedback {
    /** The key that focuses the field. On Claude this is a digit (INSTALL-DEPENDENT —
     *  `showClearContextOnPlanAccept` adds a row, making it 4 instead of 3). On Grok it is `z`.
     *  Nothing may assume a fixed value. */
    key: string;
    /** `❯` is on this row: the field has the keyboard and every digit is swallowed as a character. */
    focused: boolean;
    /** What the box holds; `""` while it shows its placeholder. See the caret hazard above. */
    text: string;
    /** Absent = `plan-change` (Claude). Set explicitly when the row is not that input. */
    purpose?: PromptFeedbackPurpose;
    /** Set on `answer` rows only: where the pointer stands, which the walk onto a filled field reads.
     *  Not part of the dialog's identity (`identityDiff`): the walk moves it on purpose. */
    pointer?: AnswerFieldPointer;
}

/** A recognised single-choice dialog: the question, its selectable options, and the family. */
export interface PromptModel {
    question: string;
    options: PromptOption[];
    /** AgentPocket: source line of each printed choice, including rows without a one-shot action. */
    optionLines?: number[];
    family: PromptFamily;
    /**
     * The card's own caption, when the dialog names itself with a title the family's generic caption
     * ("Choose an option", …) would otherwise cover — e.g. `/resume`'s "Resume session" or "Resume
     * session (1 of 50)" (ADR 0058). Absent means the renderer keeps the family caption every other
     * `select`/`permission`/`trust`/`plan` card already shows; this never changes their behaviour.
     */
    caption?: string;
    /** The dialog's inline free-text input row, when it has one. Absent on dialogs without one. */
    feedback?: PromptFeedback;
    /**
     * What the dialog asks about: the rows it paints between its own top edge and its question, with
     * the dialog's chrome removed (its indent, a `│` gutter, dashed rules, a stock tip) and the
     * terminal's styles kept. A permission dialog's header (`Bash command · from the … agent`), its
     * description, the command or diff, and any warning. Leading and trailing blank rows are trimmed
     * and a run of blank rows is one. No row cap: the renderer bounds the height.
     *
     * Absent when the grammar found no top edge in reach, or nothing between the edge and the
     * question. A dialog whose top edge is above the read gets the rows that are in it instead, and
     * {@link subjectCut}. Display only: it plays no part in identity, `signature` already covers these rows.
     * The card used to leave the subject in the raw mirror above it, which the docked card (ADR 0059)
     * and the journal-based Chat view no longer show.
     */
    subject?: PromptSubjectLine[];
    /**
     * The dialog's top is ABOVE the read: its top edge, and maybe its header and the start of its
     * command, scrolled off the screen (a command taller than the pane). {@link subject} then holds
     * only the dialog's rows that ARE in the read, from the read's first row down to the question, or
     * is absent when the question is the first thing in it. The card says the request starts above the
     * screen. Display only, like `subject`: the ask still has no region (`askRegion: null`), and
     * `signature` is what it was, so a tap goes the way it went before (the Ask route refuses it,
     * bridge/surface/ask.ts `NO_EDGE_DETAIL`). Absent whenever the top edge is in the read.
     */
    subjectCut?: true;
    /**
     * The grammar's declared FACT that its pointed list clamps at both ends: Up on the first row and
     * Down on the last row leave the pointer where it is. The action layer then commits an edge row
     * with a sticky arrow (`["Up","Enter"]` on the first, `["Down","Enter"]` on the last, see
     * {@link commitKeysFor}), so a desk arrow that lands between the bridge's re-read and its send
     * cannot move the commit off the edge row (ADR 0080 point 6).
     *
     * Set ONLY by a grammar whose source or capture proves the clamp, never guessed, and never on a
     * list that wraps (omp's `/switch` picker wraps; an extra arrow there would commit the opposite
     * edge). The edges are the first and last ROW OF THE LIST AS THE ARROWS SEE IT, which is the
     * first and last option whose plan is walk-class ({@link splitWalk}); options with any other plan
     * (a `Cancel` that sends `Escape`) are not rows. A grammar that hides rows from `options` (omp's
     * `/switch` hides over-context and current rows) or whose arrow list holds a row without a
     * walk-class plan must therefore NOT set it: the visible edge would not be the real one.
     * This is the one fact about its list a grammar may hand the action layer. It never shapes a plan.
     */
    clampedEnds?: true;
    /**
     * The dialog's identity, independent of everything OUR OWN choreography changes: the `❯` pointer,
     * the feedback row's contents, and the row's HEIGHT (a long value wraps, which re-flows the screen
     * above it). Runs from the QUESTION — not `signature`'s wider lookback — with pointers normalised
     * and the whole feedback block collapsed to one token. The feedback flow moves all three by design,
     * so its mid-flight polls compare THIS. Narrower than `signature` by exactly the subject above the
     * question, which is the part that provably drifts under the flow's own keystrokes; the ENTRY guard
     * still compares the full `signature`, so a stale tap never starts against the wrong dialog.
     * Mirrors preview-select's `coreSignature`, for the same reason.
     */
    coreSignature: string;
    /**
     * A byte-signature of the dialog's on-screen region — a bounded run of lines from ABOVE the first
     * option (capturing the subject: the diff/command/context the dialog is about) through the footer.
     * The race guard compares this so a same-SHAPED successor dialog (identical question + labels but a
     * different subject — e.g. a second edit to the same file) can't pass as the one the user saw.
     * Herdr's `revision` is a stub, so this content signature is the load-bearing freshness check —
     * it MUST be non-empty and MUST change when the region's text changes.
     */
    signature: string;
    /**
     * The dialog block alone, for the bridge's single-use ask id (M56 spec 08): the rows from the
     * dialog's own top edge to the footer, joined. That is the header, the subject inside the frame,
     * the question, the option labels and the key hints. Nothing above the edge: {@link signature}
     * reaches into the transcript, where a tool row's blinking bullet changes it every second, so an
     * ask bound to it changed under every tap. A grammar holds still what the dialog redraws on its
     * own, a countdown to answering itself (claude/prompt-select.ts), for the same reason.
     *
     * Set by a grammar whose `signature` reads above the dialog. `null` means that grammar found no
     * edge: the bridge then refuses a tap, and never binds to the lookback instead. Absent means the
     * grammar's `signature` already starts at the dialog, so the bridge binds to that.
     */
    askRegion?: string | null;
    /**
     * The same rows as {@link askRegion}, from the dialog's own top edge to the footer, as LITERAL text:
     * nothing held still. It is what a guarded key tap binds its first write to (the bridge's expected
     * prompt), in place of {@link signature}, whose lookback reaches into the transcript. A row there
     * that ticks (a tool's timer, a spinner, a clock) changed the bound region between the phone's read
     * and the bridge's, and the bridge refused the tap. The rows are a suffix of `signature`'s rows,
     * so the bridge finds them wherever it found `signature`, ending at the same row. A grammar may
     * start them lower, below a row the dialog itself redraws (Claude's self-answer countdown): the
     * phone has already compared the whole dialog by `askRegion`, and the bridge checks the rest.
     *
     * Its presence is also a fact the comparisons read: the rows under the edge hold what the dialog
     * asks about. `promptsEqual` and the ask id (lib/surface/lift.ts) compare `askRegion` only then.
     *
     * Set only with a string {@link askRegion} whose rows under the edge hold the subject (a rule
     * right above the question proves no frame), and never with {@link styledSignature} or
     * {@link bindColumns}: those describe `signature`'s rows, so a model that carries one binds
     * `signature` (harness/dialog-contract.ts).
     */
    bindRegion?: string;
    /**
     * The dialog's own rows as ORDERED LITERAL PARTS, when a row the dialog redraws by itself sits inside
     * them (Claude's self-answer countdown): the rows from the edge down to that row, then the rows after
     * it to the footer, which is {@link bindRegion}. The phone sends the list as `expected_prompt` and the
     * bridge checks every part on its fresh read, in order, the last ending where a single region would,
     * with only the left-out rows between them (bridge/prompt-binding.ts `verifyPromptParts`). So the
     * subject is checked at the moment of the key, and only the moving clock is not. An older bridge
     * refuses a list as a malformed `expected_prompt`, so it never types on a binding it cannot check.
     * Absent when no such row is in the dialog: the single region is the whole binding.
     */
    bindParts?: string[];
    /**
     * The canonical styled lines of the SAME rows as {@link signature} (`canonicalStyledLines`,
     * lib/styled-region.ts), as the wire value `encodeStyledRegion` builds: a `v1` format line, then
     * the lines, joined with "\n". Set ONLY by a grammar whose pointer, or any other state
     * a tap depends on, is visible only as a style: the bridge binds a write to the text alone, so a
     * pointer that is not in the text is invisible to it. With this set, the phone sends it as
     * `expected_styled` beside the text region and the bridge compares the colours of the very read it
     * is about to answer (ADR 0080 point 7). `promptsEqual` compares it, so a stale tap on a moved
     * style is refused at entry; `promptsSameIdentity` does not, because the pointer is the one thing a
     * walk moves. Absent for every grammar that draws its pointer as a glyph.
     */
    styledSignature?: string;
    /**
     * The display columns of the region's rows that {@link signature} was read from, when that is not
     * the whole row (`lib/column-range.ts`). Set ONLY by a grammar that reads its dialog from part of
     * each row because something beside it on the same rows moves on its own: Oh My Pi's side panel,
     * which ticks a clock beside the dialog (harness/pi/panel.ts). The phone sends it as
     * `expected_columns` beside the region, and the bridge cuts every row of its fresh read to the same
     * columns before it compares, so a change outside the range does not refuse the tap and a change
     * inside it does. `signature` (and `styledSignature`) must then hold exactly those columns of each
     * row. Absent means whole rows, which every other grammar binds: nothing changes for them, and an
     * older bridge that ignores the field compares whole rows and refuses the tap, which fails closed.
     * `identityDiff` compares it: a model that gained, lost or moved its range is another reading.
     */
    bindColumns?: ColumnRange;
    /**
     * How many of the read's last non-blank rows the region may end in, when that is more than the
     * bridge's default six (`lib/tail-lines.ts`). Set ONLY by a grammar that has recognised every row
     * below its region as its harness's OWN chrome, painted live under the dialog: Hermes's classic CLI
     * keeps a spinner, a countdown hint, a status bar and the input row under every panel, six or seven
     * rows that tick every second and so cannot be bound. The phone sends it as `expected_tail_lines`
     * beside the region and the bridge widens its tail window to it, never past `MAX_TAIL_LINES`. Built
     * with `tailLinesFor`, which adds one row of headroom. Absent means the default window, which every
     * other grammar binds; an older bridge ignores the field, keeps six rows and refuses the tap.
     *
     * Three roads were refused (ADR 0108). Binding the rows down to the tail, clocks and all: the region
     * changes every second and no tap ever lands. Raising the bridge's default window for everyone: the
     * other harnesses' dialogs sit at the tail, so it buys them nothing and widens how far up a stale
     * match may sit and still be accepted. Teaching the bridge to blank the clocks: the bridge holds no
     * pane grammar, and a Hermes rule in it would be the first. Revisit if a second harness needs a window
     * past 12 rows, or if Herdr grows a conditional write that checks the screen on its side.
     *
     * Not part of identity: it counts chrome outside the dialog, which a status row that wraps may
     * move by one without the dialog changing at all.
     */
    bindTail?: number;
}

export { type AnsiSegment, type ColumnRange };
