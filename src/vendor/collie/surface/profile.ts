// Extracted from AltanS/collie (MIT), d7d7ca2. See licenses/collie-MIT.txt.
import { type EdgeProfile } from "./edges.ts";

import { type HoldProfile } from "./hold.ts";

export type ProfileStatus = "verified" | "provisional" | "revoked";

export type HookKind = "edge" | "ask";

/**
 * What Enter does while a turn runs: `queues` (the text waits for the turn's end), `steers` (the text
 * goes into the running turn), `submits` or `ignored`. The Send Protocol presses Enter into a turn
 * only on `queues`; on any other mode it presses `keys.queueKey` when the profile names one. A
 * harness whose Enter steers may name a submit key that is not Enter at all (Codex: Tab sends on an
 * idle box and queues in a turn), so no send of text ever presses Enter there.
 */
export type EnterWhileRunning = "queues" | "steers" | "submits" | "ignored";

/**
 * What the commit key does to a command (a text with a reserved lead) entered while a turn runs, as
 * the lab measured it (M56 spec 15): `queues` (the harness draws it as a queued row and runs it after
 * the turn), `runs` (at once), `drops` or `steers`. Only `queues` lets a command take the native
 * queued path; on any other mode, or with the field absent, Collie holds the command until the pane
 * reads free.
 */
export type CommandWhileRunning = "queues" | "runs" | "drops" | "steers";

/** A queued message as the harness draws it (see `keys.queuedRow`). */
export interface QueuedRow {
    /** A regular expression source for the row that starts the text, with the named group `text`. */
    readonly pattern: string;
    /** A regular expression source for the hint row by the queued texts. */
    readonly hint: string;
    /** How many blank rows may stand between the queued texts and the hint. */
    readonly hintGap: number;
    /**
     * The hint row stands over the queued texts, not under them: the witness reads downward from it.
     * Muse draws its queue that way (lab, Muse Code 1.4.10, 2026-10-18). Absent: under, as Claude
     * Code and Codex draw it.
     */
    readonly hintAbove?: boolean;
    /**
     * A regular expression source for the rows of another kind of entry the harness draws in the same
     * block, between the texts and the hint: they are passed over, with the indented rows they wrapped
     * onto. pi 1.3.0 draws its `Follow-up: <line>` rows between its `Steering: <line>` rows and the
     * `↳ Alt+Up` hint (live rerun 2026-10-23). Optional: without it the texts stand right by the hint.
     * With a `header`, it names the header of another block stacked over the same hint: the texts under
     * it are that block's. OMP 18.6.1 draws `Steering · 1` / `1. say banana` / `After yield · 1` /
     * `1. ok` / `└ Alt+↑ to edit`, one hint under both blocks (live rerun 2026-10-23, second pass).
     */
    readonly between?: string;
    /**
     * A regular expression source for the header row over the first text, when the hint stands under
     * the texts: the block counts only under such a row. OMP 18.6.1 draws one block shape for two
     * things, `After yield · N` over its queued texts and `Steering · N` over a steer that waits for
     * the turn's next step (live rerun 2026-10-23), the same `N. <line>` rows and `└ Alt+↑ to edit`
     * hint under both. Optional; never with `hintAbove`, where the hint is the header.
     */
    readonly header?: string;
}

/**
 * One way the harness shows that a steer reached the running turn (see `keys.steerWitness`, M69). Each
 * read after the steer key asks every witness; one that holds says `steered`. Three shapes, by field:
 *
 * - `hint` set: a block drawn like a queued row (see {@link QueuedRow}): a hint row and, by it, the rows
 *   that hold the texts, each starting on a row `pattern` matches (with the named group `text`).
 * - `transcript: true`: the text itself as a row above the box, a row `pattern` matches whose group
 *   `text` (with the rows it wrapped onto) is the whole text. It counts only when there are more such
 *   rows than on the read the steer key was bound to, no queued row of the profile holds the text, and
 *   the box let the text go (it reads empty or holds other text).
 * - neither: a marker row `pattern` matches (no group `text`) above the box, more of them than on the
 *   read the steer key was bound to, and the box let the text go.
 */
export interface SteerWitness {
    /** A regular expression source for the row. */
    readonly pattern: string;
    /** With a hint: the hint row of the block, as in {@link QueuedRow.hint}. */
    readonly hint?: string;
    /** With a hint: how many blank rows may stand between the texts and the hint. */
    readonly hintGap?: number;
    /** With a hint: the hint stands over the texts, as in {@link QueuedRow.hintAbove}. */
    readonly hintAbove?: boolean;
    /** With a hint: the rows of another entry that may stand in the block, as in {@link QueuedRow.between}. */
    readonly between?: string;
    /** With a hint under the texts: the header row over them, as in {@link QueuedRow.header}. */
    readonly header?: string;
    /** The text itself as a transcript row above the box (see above). */
    readonly transcript?: true;
}

export interface VersionRange {
    /** `X.Y.Z - X.Y.Z`, both ends included. The upper end may be `*`. */
    readonly range: string;
    /** The lower end of `range`, parsed. */
    readonly low: string;
    /** The upper end of `range`, parsed. Null for `*`, no upper end. */
    readonly high: string | null;
    readonly status: ProfileStatus;
    /** The newest version a person or the lab proved this range against, or null. */
    readonly verifiedThrough: string | null;
    /** The day of that proof (`YYYY-MM-DD`), or null. */
    readonly verifiedOn: string | null;
}

/**
 * A frame anchor: a row pattern, the display cells it must span, and the column it starts in. A
 * `blank` anchor is a row with no text at all (a box drawn with a fill colour and no edge glyphs);
 * its pattern must match the empty string.
 */
export interface FrameAnchor {
    /** A regular expression source, matched against the row text with its trailing space cut and its
     *  leading `column` spaces kept. The top anchor may hold a named group `label` (the words on the
     *  edge); the prompt anchor must hold `draft` (the hole). */
    readonly pattern: string;
    readonly minCells?: number;
    /** The row's text starts in exactly this column: that many spaces, then a character that is no space.
     *  With `maxColumn`, in any column from this one to that one. */
    readonly column: number;
    /** The last column the row's text may start in. For a box that moves sideways (a splash screen
     *  centres it). Optional. */
    readonly maxColumn?: number;
    /** The edge is a blank row. Only the top and bottom anchors may be blank. */
    readonly blank?: true;
    /**
     * The bottom anchor only, on the interior walk: the box has no bottom edge and ends on the last
     * non-blank row of the screen. The anchor's pattern is not read.
     */
    readonly open?: true;
}

/** A notice the harness draws above its live box (`idle.notices`), read by surface/notice.ts. */
export interface NoticeHead {
    /** A regular expression source, matched on the notice's first row with its trailing spaces cut: it must not need a trailing space. */
    readonly head: string;
    /**
     * True for a head that may stand over a body: after its continuation rows and a blank row, rows
     * indented by two spaces or more, down to the key block. Optional.
     */
    readonly body?: true;
    /**
     * True for a head whose key block prints single letters (`y: Yes   n: No`) instead of digits: the
     * reader takes lettered keys under this head and no other, and digits under it no more. Optional.
     */
    readonly letters?: true;
}

/** A named row under the box (`idle.volatile.below.footerRows`). */
export interface FooterRow {
    /** What the row is, for a trace or a log line. */
    readonly name: string;
    /** A regular expression source, matched on the row with its trailing space cut. */
    readonly pattern: string;
    /**
     * True for a row the harness adds, drops or redraws on its own while the box keeps the keys
     * (Claude Code's agents panel gains a row when a background agent starts or resumes, and loses it
     * when one ends). The Send Protocol leaves such a row out of its count of the rows under the box,
     * but only on a read whose frame walk accepted it inside the named footer run
     * (`Frame.volatile.named`): a row that only looks like one, outside an accepted run, still counts.
     * Optional.
     */
    readonly chrome?: true;
}

/**
 * Blank rows the harness may leave between its box's bottom edge and its own status rows, over a named
 * footer run (`idle.volatile.below.edgeGap`). Claude Code keeps a row for a statusline that prints an
 * empty line, or that has not printed yet, and draws its mode row under that row.
 */
export interface EdgeGap {
    /** At most this many blank rows straight under the bottom edge: 1 or 2. */
    readonly rows: number;
    /**
     * A regular expression source, matched on each row between the gap and the named footer run with its
     * trailing space cut (Claude Code's mode row). A row it does not match fails the walk.
     */
    readonly statusRow: string;
}

/**
 * A row under a box that says the box belongs to another screen of the harness, not to the
 * conversation (`idle.volatile.below.otherScreens`).
 */
export interface OtherScreenRow {
    /** The screen in plain words, for the receipt's detail: "agents screen". */
    readonly name: string;
    /** A regular expression source, matched on the row with its trailing space cut. */
    readonly pattern: string;
}

/**
 * The harness's own completion list for a slash command (`idle.volatile.below.commandList`), drawn
 * in the rows at the box while the box holds the command: one entry per row, the command in the
 * left column and its description in a second column, a long description wrapped onto rows indented
 * to that column. A pointer marks the entry Enter picks. Each source is matched on a row with its
 * trailing space cut; `pointer` and `entry` hold the command in the named group `command`.
 */
export interface CommandListRows {
    /**
     * The highlighted entry: the pointer glyph, the command, and maybe its description. It may hold the
     * named group `alias`: another name the harness lists beside the command and runs as that same
     * command (`/clear (new)`, listed for a typed `/new`), written without the command's leading marks,
     * which it takes from the command. Name the group only where the harness draws its aliases in that
     * place and no other text can stand there.
     */
    readonly pointer: string;
    /** Any other entry: the command, and maybe its description; it may hold the group `alias` too. */
    readonly entry: string;
    /** A row of the list that is no entry, under an entry: a wrapped description, or a count row ("(1/24)"). */
    readonly wrapped: string;
    /**
     * The lead the list leaves off its commands: a list that shows `model` for `/model` names `/` here,
     * and the pointed command reads as the lead and the name. Optional: with none, the group `command`
     * is the command as typed.
     */
    readonly lead?: string;
    /**
     * Where the harness draws the list at the box: under its bottom edge, over its top edge, or
     * inside it, between the prompt row and the bottom edge. Optional: under and above, under first.
     */
    readonly sides?: readonly CommandListSide[];
    /**
     * The harness's own rows that stay on screen under a list drawn under the box (a folder row and a
     * stats row): the first row after the list matches `pattern`, and from it to the screen's last row
     * the rows are one run with no blank row, at most `maxRows` tall. Optional: with none, the list runs
     * to the screen's last row.
     */
    readonly footer?: CommandListFooter;
    /**
     * Prefixes the harness lists some commands under, with the bare name after them: OMP lists a skill
     * as `skill:<name>`. A pointer on `<namespace><name>` also stands for the typed `<lead><name>`, but
     * only when no entry of the list is `<lead><name>` itself. A profile names a namespace only when the
     * harness runs the pointed entry on Enter and lists `<namespace><name>` for a typed `<lead><name>`
     * only when no command of that name exists, so both spellings run the same entry. Optional.
     */
    readonly namespaces?: readonly string[];
    /**
     * The highlighted entry carries no pointer glyph: it is the entry-shaped row whose command run
     * is painted bold, and `pointer` then names the same shape as `entry`. A read with no styled
     * rows at hand finds no pointer on such a list, never a guessed one. Optional.
     */
    readonly pointerBold?: boolean;
    /**
     * The highlighted entry carries no pointer glyph: it is the one entry-shaped row whose command
     * stands on a background other than the box's own fill (what the box's top edge row paints in the
     * column where the command starts), and `pointer` then names the same shape as `entry`. Every other
     * entry sits on that fill. A read with no styled rows at hand finds no pointer, and one with more
     * than one entry off the fill finds no list. Never with `pointerBold`. Optional.
     */
    readonly pointerFill?: boolean;
    /**
     * The list is drawn in the box's own edge run, right over its top edge: its rows carry the box's
     * edge glyph, so the interior walk (`idle.frame.walk`) ends at the list's lowest entry and the top
     * edge is the row under it. A command is then pressed over such a list only when the list's pointer
     * is read and rests on the typed command. Needs the side `above`. Optional.
     */
    readonly inEdgeRun?: boolean;
    /**
     * The harness paints a bracketed argument hint (` [<model-id>]`) after a complete command in
     * the box, in the bottom rule's colour, and takes it away the moment an argument is typed: it
     * is no draft text, so the frame leaves it out of the draft it reads. Only a trailing bracketed
     * run in that colour after one of the inside list's own entries is left out; a bracketed run
     * typed in the draft's own colour stays. Optional.
     */
    readonly argumentHint?: boolean;
    /**
     * Once a space follows the command word the list under the box is that command's list of
     * arguments (OMP's `/goal` lists `pause`, `resume`, ...). A pointer on exactly the argument
     * already typed is then the typed command's own typeahead, as a pointer on the typed command
     * is for a bare command: Enter runs what is typed. A list that holds the command word itself
     * is the list of commands and never reads this way. A profile names it only where a lab run
     * showed Enter run the typed text with that list open. Optional.
     */
    readonly argumentList?: boolean;
    /**
     * The harness draws a fuzzy list under the box for any text that starts with the lead (OMP's
     * `/help` lists ten commands that match it in part, the pointer on the first), so the list is the
     * text's own popup whatever it points at. The Surface leaves its rows out of the cue read, and a
     * box under a list as tall as the harness draws it is still found. Whether Enter would run what is
     * typed stays the pointer's question ({@link pointsAt}). Needs `lead`. A profile names it only
     * where a lab run showed that list under every text that starts with the lead. Optional.
     */
    readonly leadOpens?: boolean;
    /**
     * A list left on screen under an EMPTY box is stale: the harness did not redraw the rows after the
     * text that opened the list was cleared (OMP 18.12.6 keeps `❯ ↻ loop` under the box after a cancelled
     * `//comment`), and the rows go with the next key typed. The rows under the box count none of its
     * rows, so the probe character that closes the list does not read as a screen that moved. A profile
     * names it only where a lab run showed the row go at the next key. Optional.
     */
    readonly staleWhenEmpty?: boolean;
    /**
     * A regular expression source for a box text that opens no command list. The harness draws a popup of
     * another kind under such a text, and its rows can look like a list's entries: OMP completes a file
     * path at the start of the box (`/home/me/pic.png`, `~/pic.png`, `./pic.png`, `@/tmp/pic.png`) with a
     * popup of file names, one `❯ pic.png` row for the path of one file, and a file name has the shape of a
     * command. A box whose text matches reads no command list, so the row under it is no list pointing at
     * another command and Enter there is not refused for it. Matched on the box's text, the rows of a
     * wrapped draft joined. A profile names it only where a lab run showed that popup under the text. Optional.
     */
    readonly notForText?: string;
}

/**
 * One typeahead popup the harness draws under the box for the text's last word (OMP's `@` file popup, the
 * `#` issue and pull request popup, the `:` emoji popup). It is the text's own popup, not a dialog.
 */
export interface PopupRule {
    /** A word for the rule, unique in the profile. */
    readonly name: string;
    /** A regular expression source for the box text that opens the popup. It cannot match an empty text. */
    readonly text: string;
    /**
     * A regular expression source for each row of the popup, with the named group `pointer` set on the
     * pointed row (and only there). It cannot match a blank row.
     */
    readonly rows: string;
    /**
     * The rows stay on screen under an EMPTY box after the text that opened them is gone (OMP 18.6.1 keeps
     * `PR #1` and `Issue #1` under a box cleared with Ctrl+C), and go with the next key. Optional.
     */
    readonly staleWhenEmpty?: true;
    /**
     * The popup completes the last word of the text, and it is closed once that word is already the pointed entry: the
     * text ends with the pointed row's `entry` group after a `/` (OMP 18.12.6 closes its path popup and Enter submits
     * the text when the typed path equals the one entry). Needs the group `entry` in `rows`. Optional.
     */
    readonly closedWhenTyped?: true;
}

/** `idle.volatile.below.popups`: the popups a box's last word opens ({@link PopupRule}). */
export interface PopupRows {
    /**
     * True: the harness's `keys.submit` ignores an open popup (OMP's Ctrl+Q runs before the autocomplete
     * handler), so a send committed with that key goes out with the popup open. A send committed with
     * `keys.commandSubmit` does not: Enter acts on the popup, and that send keeps its refusal.
     */
    readonly submitIgnores: true;
    /** The popup's most rows. */
    readonly maxRows: number;
    readonly rules: readonly PopupRule[];
}

/** A side of the box a command list stands on. */
export type CommandListSide = "under" | "above" | "inside";

/** The rows that stay under a command list drawn under the box ({@link CommandListRows.footer}). */
export interface CommandListFooter {
    /** A regular expression source for the footer's first row, matched with its trailing space cut. */
    readonly pattern: string;
    /** The footer's most rows. */
    readonly maxRows: number;
}

/**
 * The rows a box always draws under the draft that hold no draft text (a model row inside the box,
 * and the padding between it and the bottom edge). The interior walk (`idle.frame.walk`) takes them
 * off the draft.
 */
export interface FrameTrailer {
    /** A regular expression source for the one row that must stand last inside the box. */
    readonly row: string;
    /** A regular expression source for the padding rows allowed between that row and the bottom edge. */
    readonly pad?: string;
    /** How many padding rows at most. */
    readonly maxPad: number;
    /**
     * True when the trailer row is the box's own key hint: the keys that submit and cancel this box,
     * drawn inside it (OMP's answer editor prints `⏎ or Ctrl+Q submit  ⎋ cancel` there). No modal cue
     * reads that row or its padding ({@link Frame.hint}), so the box's own hint never reads as a dialog's
     * footer. The row pattern is what makes it safe: name it only for a pattern that matches the hint
     * the harness draws for this box and no other row. Optional.
     */
    readonly hint?: true;
}

/** One shape of the input box: its anchors, bounds and the fields of its walk (`idle.frame`). */
export interface FrameLayout {
    readonly top: FrameAnchor;
    /** Must hold the named group `draft`: the hole where the person's text sits. */
    readonly prompt: FrameAnchor;
    /** With `open` set (interior walk only), the box has no bottom edge: it ends on the last row of the screen. */
    readonly bottom: FrameAnchor;
    /** Spaces in front of a wrapped draft row inside the box. */
    readonly continuationIndent: number;
    /**
     * For a profile that draws its dialogs in the box's place (`dialogsInBox`): the columns in front of the
     * rows under the prompt row that hold the draft (OMP's `╰─ ` is three wide, so its draft continues at
     * three spaces). A row inside the box that starts with that many spaces is the draft's, and a dialog
     * the person quoted in it is no dialog: the modal cues leave those rows out. A dialog drawn in the box's
     * place starts at the box's own column. Optional, 1 or more.
     */
    readonly draftIndent?: number;
    /**
     * For a profile that draws its dialogs in the box's place (`dialogsInBox`): true when no dialog the
     * harness draws there points with the prompt glyph, so the glyph on the prompt row is always the box's
     * own and the only list under it is the profile's command list (`volatile.below.commandList`). A draft
     * typed with newlines then reads as the box's own lines, not as a pointed list between two rules, when
     * no row of it is an option row or a key hint and no named command list stands in
     * the box (cues.ts `draftWrap`). Muse points with `›` and `⟩` in its dialogs and keeps `❯` for its
     * prompt (#552). pi draws its menus with the same `❯` as its prompt, so it must not name this; it names
     * `draftCaret`. Optional.
     */
    readonly draftLines?: boolean;
    /**
     * The narrower form of `draftLines`, for a profile whose dialogs may point with the prompt glyph: true
     * when the box's editor draws its own cursor as one reverse-video cell in the draft. A draft typed with
     * newlines then reads as the box's own lines only while its rows hold exactly one such cell, one cell
     * wide, and no option row, key hint or named command list (cues.ts `draftWrap`). A list a dialog draws
     * holds no text cursor among its rows, and a highlighted row is wider than one cell. A read with no
     * styling has no cell, so it stays a list: the safe side. pi's editor draws the cell (pi-tui
     * `renderFakeCursor`) and an extension may put `❯` in front of it (#722). Optional.
     */
    readonly draftCaret?: boolean;
    /**
     * More placeholder shapes (`idle.placeholders.patterns`, the same plain-read-only fallback) that hold
     * for THIS layout alone. A profile with several layouts (`idle.frameAlternates`) whose hints differ
     * names them here, so a hint of one box never reads a draft typed in another as empty. Optional.
     */
    readonly placeholderPatterns?: readonly string[];
    readonly maxDraftRows: number;
    /** How many rows above the last non-blank row the bottom edge may sit (the frame module's
     *  search bound, M56 spec 03): the tallest thing the harness draws under a live box. */
    readonly maxTailRows: number;
    /**
     * An open box only: how many rows an extension's widget may take in one unbroken run right under
     * the box. Past `maxTailRows`, a box is still found while every row under it up to the screen's last
     * row is painted (no blank row) and none of them is a row of the profile's command list, and the run
     * is at most this tall. The list rows keep the tail bound, because a list under the box is read as
     * the typed command's own or not at all ({@link CommandListRows}). Optional: with none, the tail
     * bound is the only bound.
     */
    readonly maxWidgetRows?: number;
    /**
     * The edges walk only: how many more rows the status row that is the bottom edge may wrap onto (#838).
     * On a narrow pane a harness may wrap that row, and its next row has the bottom edge's shape too. Then
     * the lowest row of that shape is no edge: when the row over it has the shape as well, and the upper
     * row is full to the screen's width where the lower one goes on, the walk tries the box one row up, at
     * most this many times, and the rows under the edge walk as status rows. A third row of the shape past
     * the bound, or an upper row with room for the lower row's first word, finds no box. Optional: with
     * none, only the lowest row is tried. At most {@link MAX_BOTTOM_WRAPS}.
     */
    readonly bottomWraps?: number;
    /**
     * How the walk finds the box. `edges` (the default) walks up from the bottom edge: rows that are
     * no edge are the wrapped draft, the first edge row is the prompt row, the top edge is over it.
     * `interior` walks up from the bottom edge (or from the last row, with no bottom anchor) to the
     * nearest top edge. The prompt row is then the first row under it that matches the prompt anchor,
     * and a blank row may match, so a box with no prompt glyph can be framed.
     */
    readonly walk?: FrameWalk;
    /**
     * The interior walk only. A regular expression source: the rows of the box are one unbroken run
     * of rows that match it, and the top edge is the nearest row of the run that matches the top anchor
     * and not the prompt anchor, or else the first row of the run. Without `rows` the top edge is the
     * nearest row that matches the top anchor.
     */
    readonly rows?: string;
    /** The interior walk only. Rows under the draft that are no draft text. Optional. */
    readonly trailer?: FrameTrailer;
    /**
     * The interior walk only. A regular expression source with the named group `text`, applied to
     * every interior row that is not the prompt row to take the draft text out of it. Without it a
     * row counts as its trimmed text.
     */
    readonly continuation?: string;
    /**
     * The interior walk only. A regular expression source the first non-blank row under the bottom
     * edge must match, when there is one. A box with a blank prompt row has the same shape as the
     * gap between a notice and the real box, so the row the harness always draws under the box
     * (its status line) tells them apart. Optional; a closed box only.
     */
    readonly under?: string;
    /**
     * The interior walk only, with `under`. True when a PAINTED footer passes the `under` test too,
     * whatever its words: a row straight under the bottom edge whose first visible run has a foreground
     * colour or is dim, opening one run with no blank row that ends the screen and is at most
     * `volatile.below.maxRows` tall. An extension may replace the harness's status line with its own
     * (pi's `ctx.ui.setFooter`, issue 485), and it paints it as the harness does, while a draft row cut
     * from its box is plain. The run's shape is the rest of the test: the harness paints a picker's
     * list and a dialog's title too, and those stand apart by a blank row or run past the bound. Optional.
     */
    readonly underPainted?: boolean;
    /**
     * The interior walk only, with `rows`. True when the text in front of the draft hole on the prompt
     * row is the box's own prompt glyph, never a dialog's pointer. On a harness that draws its dialogs in
     * the box's place (`idle.dialogsInBox`) the modal cues read the rows from the top edge down, and there
     * this glyph reads as blank. Without it a draft that wraps reads as a pointer on a listed row (the
     * glyph's row, and a wrapped row in the hole's column) between two rules, which is an overlay. `rows`
     * must name every row the box may hold, so a box with any other row inside is no box. Optional.
     */
    readonly ownPrompt?: boolean;
    /**
     * How the harness's editor shows a draft taller than the box (omp gang, 2026-10-25). Optional: a
     * layout without it grows with its draft, so the box always shows the whole text.
     */
    readonly scroll?: FrameScroll;
    /**
     * This shape of the box answers a question the agent asked: it opens in the composer's place while a
     * question waits (OMP's answer editor for `Other (type your own)` and `n note`), and what is sent there
     * is the answer. A person's send from the phone may type into it, with the usual probe, check and
     * submit; a held send, a walky talky message and every other caller wait for the question to close
     * (the Send Protocol's `ANSWER_BOX`), and so does a command, which the box would take as the answer.
     * The frame carries it ({@link Frame.answers}). Optional.
     */
    readonly answers?: true;
    /**
     * The keys that send a text from this shape of the box, when they are not `keys.submit`: the key its
     * own hint names. Pressed on every path a send into this box takes, since a box that answers a
     * question has no turn to queue behind. Never Escape. Optional: without it the box takes the
     * profile's keys.
     */
    readonly submit?: readonly string[];
    /**
     * A line break typed into this shape of the box submits it (OMP's answer editor takes a raw line feed
     * as Enter): a text of more than one line is refused `multiline` before any key, never split into
     * an answer and a stray message. Optional.
     */
    readonly newlineSubmits?: true;
    /**
     * This shape of the box is a sign-in field: the agent asks for the code or the redirect address a
     * login page shows, or for a key (Claude Code's `Paste code here if prompted >`, pi's `paste the
     * authorization code / redirect URL here:`). What is typed there is a secret. The frame carries it
     * ({@link Frame.secret}), the Surface names it (`field: "secret"`), the phone keeps no draft of it,
     * and the bridge keeps no line of it. Only the prompt row and the rows under it are the draft: the
     * rows above it are the agent's own words. Needs `answers` and `newlineSubmits`. Optional.
     */
    readonly secret?: SecretField;
    /**
     * In `idle.frameAlternates` only: this layout is tried before the main one. For a screen the main
     * layout also reads as a box (pi draws its login panel between the rules of its editor), where the
     * narrower shape must win. Optional.
     */
    readonly precedes?: true;
}

/** How a sign-in field is drawn ({@link FrameLayout.secret}). */
export interface SecretField {
    /**
     * A regular expression source the row right over the prompt row must match: the field's own label,
     * when the label stands above the field and not on its row. Optional.
     */
    readonly lead?: string;
    /** How the field draws what is typed, when it hides it. Optional: without it the field shows the text. */
    readonly mask?: SecretMask;
    /**
     * The field is one row that scrolls: a text longer than the row shows only its end (pi 1.3.0). The
     * Send Protocol then takes the end of the text it typed, at least 16 characters of it, as the text.
     * Optional.
     */
    readonly tail?: true;
    /**
     * The field wraps a text longer than the row under its label and never cuts it (Claude Code 2.1.325's
     * first-run field). Its rows join with no space, and only the last row shows clear characters: at
     * most `mask.clear`, fewer when the last row holds fewer. The Send Protocol then checks the joined
     * rows by their length and that clear tail. Optional.
     */
    readonly wrap?: true;
}

/**
 * A field that hides what is typed: each character as `glyph`, the last `clear` characters as typed
 * (Claude Code 2.1.325: `***************ESTATE`). With `cut`, a text too long for the row ends in that
 * glyph and shows no clear characters at all. The Send Protocol checks the shape against the text it
 * typed: the length and the clear tail, or, on a cut row, that the row is full of the mask glyph.
 */
export interface SecretMask {
    readonly glyph: string;
    readonly clear: number;
    readonly cut?: string;
}

/**
 * A box that stops growing at a height and scrolls its draft inside ({@link FrameLayout.scroll}).
 * OMP 18.6.1 and 18.12.6 cap their editor at 17 draft rows on a pane of 30 rows or more and keep the
 * cursor's rows in view: after typing, the LAST rows. A box read at that height may hold more text
 * above its first row, so the Send Protocol compares only the visible rows, against the end of the text
 * it typed, and empties such a box only when it knows how long the draft is.
 *
 * Two ways mark a box scrolled, each on its own: `rows` on a box whose prompt row is in view, and
 * `marker` on one whose prompt row scrolled out. Claude Code 2.1.331 caps its box at a share of the
 * pane's height, so no row count tells; its `rows` is `maxDraftRows` (a box the walk never reads that
 * tall), and only its `marker` decides.
 */
export interface FrameScroll {
    /** Which rows stay in view: `tail`, the last ones (the cursor's, at the end of a typed text). */
    readonly keeps: "tail";
    /**
     * The row count that marks a box with its prompt row in view as scrolled: a box that shows this many
     * non-blank draft rows or more may hide text above them; one that shows fewer shows the whole draft.
     * It decides nothing about a box whose prompt row is out of view (`marker`). A layout whose height
     * no count tells sets it to `maxDraftRows`, so the count never decides there.
     */
    readonly rows: number;
    /**
     * The top-edge label that marks a box as scrolled past its prompt row (Claude Code's `↑ 2 more`):
     * where the walk up from the bottom edge meets an edge with this label and no prompt row, the rows
     * between the edges are the visible tail of a longer draft. Such a box always hides text above its
     * view, whatever the rows in view hold. Absent: a box with no prompt row is no box.
     */
    readonly marker?: string;
}

/** The ghost text after the cursor ({@link Profile.idle.inlineHint}). */
export interface InlineHint {
    /** The foreground colours the ghost text is painted in, each as `rgb(r,g,b)`. */
    readonly fg: readonly string[];
}

/** How the frame module walks to a box. `edges` is the walk up from a bottom edge to a prompt row and a top edge. */
export type FrameWalk = "edges" | "interior";

/** `identity.viewerInFront`: the flag a harness's session host names its viewer's pid after (bridge/surface/relay.ts). */
export interface ViewerInFront {
    readonly hostFlag: string;
}

export interface Profile {
    readonly id: string;
    readonly identity: {
        readonly binary: string;
        readonly versionCommand: readonly string[];
        /** A regular expression source. The first match in the command output is the version. */
        readonly versionRegex: string;
        /**
         * The harness can move a session into a host process of its own and leave a viewer in the pane
         * (bridge/surface/relay.ts): the session host runs `binary` and names the viewer's pid as the argument
         * after `hostFlag` (a long flag, `--` and lower-case letters, digits and dashes). Only a profile that
         * declares it gets the parent walk, and only a host that names a viewer in the pane's foreground places
         * an edge. Absent: an edge from outside the foreground is dropped, as for every other harness.
         */
        readonly viewerInFront?: ViewerInFront;
        /**
         * Other names a multiplexer reports for this harness (Herdr reports Antigravity as `agy` and as
         * `antigravity`). The bridge files each of them under this profile. Optional; never the id of a profile.
         */
        readonly agentNames?: readonly string[];
    };
    readonly versions: readonly [
        VersionRange,
        ...VersionRange[]
    ];
    readonly idle: {
        readonly frame: FrameLayout;
        readonly placeholders: {
            readonly texts: readonly string[];
            /**
             * Text that starts with one of these is a placeholder too, for a harness whose placeholder holds
             * a suggestion that changes. Optional. A draft that starts the same way reads as a placeholder,
             * which stalls a send and never sends one into a dialog.
             */
            readonly prefixes?: readonly string[];
            /**
             * Regular expressions (sources); a draft text that one matches whole, blanks at its ends cut,
             * is a placeholder too. For a harness whose placeholder rotates through hints of one shape and
             * whose screen may come as plain text, with no faint attribute or colour to mark it (Claude
             * Code's `Try "…"` hints on herdr-core, 2026-10-30). Optional. A fallback: it counts only on a
             * read with no styling anywhere (no colour, no attribute), so on a coloured multiplexer the
             * faint and colour tests decide and a typed draft of that shape stays a draft. On a plain read
             * a typed draft of that exact shape still reads as a placeholder.
             */
            readonly patterns?: readonly string[];
            /** The SGR attribute the placeholder renders with (2 is faint). */
            readonly sgr: number;
            /**
             * The foreground colours the placeholder renders in, each as `rgb(r,g,b)`, for a harness that
             * paints the text of an empty box (a tip, a prompt suggestion) in a grey of its own and no
             * faint attribute. A hole whose every visible run wears one of these colours is a placeholder
             * too; one run in any other colour is typed text. Optional.
             */
            readonly fg?: readonly string[];
            /**
             * The empty box may show any text as its placeholder: a suggestion the harness writes itself
             * (Claude Code's prompt suggestion, `cat hello.txt to verify`), which no text, prefix or pattern
             * can name, marked only by the SGR attribute or the colours above. On a read with no styling
             * (herdr-core) such a box reads as a draft, so the Send Protocol proves it by where its probe
             * character lands: after the text, a typed draft; at the start of the box, the placeholder, and
             * the box is empty. Optional; a styled read never takes that path.
             */
            readonly anyText?: true;
            /**
             * The empty box may show a suggestion in free words drawn in any style: the harness paints it in
             * its theme's colour, which a profile cannot list (omp's prompt suggestion takes the `dim` colour
             * of whichever of about a hundred themes is active, issue 854). So even a styled read cannot tell
             * it from a typed draft, and the Send Protocol and Clear prove such a box by behaviour on every
             * read: one probe character makes the whole text go (the box shows the probe alone), and one
             * Backspace brings the same text back. A typed draft keeps its text when a character is typed,
             * so it never passes. Optional.
             */
            readonly anyStyle?: true;
            /**
             * False when a reverse-video cell on the first glyph of the hole is typed text, not a caret on a
             * ghost suggestion. Absent means the caret is skipped (a hole is still a placeholder when one
             * leading reverse-video cell is followed by faint or ghost-coloured cells). For a box whose hint
             * under a caret must read as a draft, such as a shell prompt a send would run as a command.
             */
            readonly caretOnGhost?: false;
        };
        readonly volatile: {
            readonly above: {
                readonly maxRows: number;
                /**
                 * The rows above the box may lose text once the box holds a character (a welcome picture
                 * that hides). The Send Protocol then accepts rows above that only lost text. Optional.
                 */
                readonly losesText?: true;
                /**
                 * Rows above the box may repaint by themselves in place: a counter, a clock or a spinner that
                 * an extension's widget draws over the editor. The Send Protocol then reads every digit run
                 * and braille glyph above the box as a fixed mark; a row that changes any other character,
                 * or a new row, still moves the screen. Optional.
                 */
                readonly ticks?: true;
            };
            readonly below: {
                readonly maxRows: number;
                readonly footerMaxRows: number;
                /**
                 * Hint rows under the box that the harness hides or swaps while the box holds text, as
                 * regular expression sources. The Send Protocol leaves them out when it compares the rows
                 * under the box. Optional.
                 */
                readonly hints?: readonly string[];
                /**
                 * A hint row under the box may lose text once the box holds a character: the harness hides
                 * one part of the row and leaves the rest standing (Codex drops `? for shortcuts` and keeps
                 * the segment after it). The Send Protocol then counts a later row under the box as that hint
                 * row when its words are the hint row's words with some left out, in order, at least one
                 * kept. A row with a word added or changed, or a row no hint row gives, still counts. Optional.
                 */
                readonly losesText?: true;
                /**
                 * The last rows under the box may go to the box when a draft needs their room: Claude Code in a
                 * short pane drops its mode row and then its statusline. The Send Protocol then counts those
                 * rows as kept when the rows left are the first ones, unchanged and in order, and the box grew
                 * by at least as many rows. A row with new or changed text still counts. Optional.
                 */
                readonly losesRows?: true;
                /**
                 * Rows the harness draws under its box that are neither a statusline nor a dialog, each with a
                 * name and a regular expression source (Claude Code's agents panel and its hints). The frame
                 * walk steps over them: a run of them at the bottom, set apart by a blank row, is a footer of
                 * its own. No modal cue reads a row one of them matches. Optional.
                 */
                readonly footerRows?: readonly FooterRow[];
                /**
                 * Blank rows that may stand between the bottom edge and the status rows over a named footer
                 * run ({@link EdgeGap}): the frame walk accepts the gap only when a named run stands at the
                 * bottom and every row between the gap and that run matches `statusRow`. A popup, a dialog or
                 * a person's statusline text there still fails the walk. Needs `footerRows`. Optional.
                 */
                readonly edgeGap?: EdgeGap;
                /**
                 * Rows that another screen of the harness draws under a box of its own, each with the
                 * screen's name in plain words and a regular expression source (Claude Code's agents screen
                 * and its key-hint row, "enter to return · ..."). A box with such a row under it is not the
                 * conversation's box: once text is typed, a message never gets Enter there, whatever the
                 * row count under the box. The Surface reads such a box as `unreadable`, and a send is refused
                 * at S0. Claude also names its agents panel's mode row with an agent picked, where the keys act
                 * on the panel. Optional.
                 */
                readonly otherScreens?: readonly OtherScreenRow[];
                /**
                 * The harness's completion list for a slash command ({@link CommandListRows}). At a box that
                 * holds a command, a list whose pointer rests on that same command is the command's own
                 * typeahead, not a dialog: Enter there picks the typed command. A list that points at another
                 * command, or at none, reads as before. Where the list hides the rows the frame walk checks
                 * under the box (a footer row, an open box's tail), a box is still found past the list, but
                 * only when the list is its own. Never Escape. Optional.
                 */
                readonly commandList?: CommandListRows;
                /**
                 * The typeahead popups under the box that the text's last word opens ({@link PopupRows}). The
                 * Surface leaves their rows out of every cue read and the Send Protocol out of its row count, so
                 * a draft with a popup open reads as a draft. Optional.
                 */
                readonly popups?: PopupRows;
            };
        };
        /**
         * Rows that mean a turn runs, as regular expression sources, read on the volatile band above the
         * box, the frame's bottom edge and the rows under it (cues.ts `runningSign`). Optional: the generic running signs above the box
         * always count. For a harness that marks a turn on its own status rows. The prompt row is read
         * too, for a harness that swaps its prompt glyph while a turn runs: a draft that happens to match
         * only reads as a turn, which sends nothing.
         */
        readonly runningRows?: readonly string[];
        /**
         * Rows that mean a turn ended without the harness's stop hook, as regular expression sources, read
         * on the volatile band above the box. Claude Code fires no Stop hook when a person interrupts a
         * turn (Escape) or refuses a permission; it draws `⎿  Interrupted · What should Claude do instead?`
         * over an idle box (lab 2.1.309, 2026-10-23). A read that shows one, whose screen reads the turn
         * idle with no dialog, ends the hook's running and dialog blocks (fold.ts) once they are older than
         * the settle time, as a stop edge would. Never a running sign. Optional: without it such a block
         * ends only on a closing edge or the lost-Stop reads.
         */
        readonly stoppedRows?: readonly string[];
        /**
         * The prompt row of a box that answers a question the agent asked, as a regular expression source
         * read on the frame's prompt row. A send typed there answers that question, so a person may send
         * into it, but a held send never goes there: it waits for an ordinary box. Optional.
         */
        readonly answerPrompt?: string;
        /**
         * Rows that mean a dialog is drawn over the screen above a live box, as regular expression
         * sources, read on every row above the box. A harness that draws its pickers and notices over
         * the transcript and leaves the box on screen needs them: the box looks free under a dialog.
         * A match makes the modal `unreadable`. On a screen with no frame at all (a full-screen picker),
         * a match in the rows the modal cues read does the same when those rows hold any cue. Optional.
         */
        readonly overlayRows?: readonly string[];
        /**
         * Rows that say a sign-in field is on screen, as regular expression sources read on the trimmed
         * text of each of the screen's last rows (secret-field.ts `signInShown`). The field's own layout
         * (`idle.frame.secret`) reads the field and draws the card; these rows are the wider net for a
         * shape no layout reads yet. Where one matches and no other box was found, the Surface still
         * names the field (`field: "secret"`): the phone keeps no draft and the bridge no line. Optional.
         */
        readonly signInRows?: readonly string[];
        /**
         * Rows that say the agent did not take a sign-in code, as regular expression sources read on the
         * trimmed text of each row of the screen (secret-field.ts `signInRejections`). After a code is sent
         * into a sign-in field, a read that shows more of them than the read before the submit key ends
         * the send as a refusal of the code (`code_rejected`): the field is gone, and so is the code. Optional; with none, a field that closes is the only evidence, as before.
         */
        readonly signInErrors?: readonly string[];
        /**
         * How long, in ms, a code sent into a sign-in field may take to settle after the submit key: the
         * agent checks the code with its server before it draws the next screen. The send stays open past
         * S2 for this long, until a read with no field stands still or an error row shows. Optional; 0 or
         * none waits S2 only.
         */
        readonly signInSettleMs?: number;
        /**
         * Rows that say a dialog Collie does not read holds the keys, as regular expression sources read on
         * the trimmed text of every row of a screen with no box. For a screen that names no key and has no
         * footer, so no cue reads it as a dialog (Claude Code's first-run theme step, when its grammar does not
         * read the list). An ask a grammar read wins over it. Otherwise the modal reads `unreadable`:
         * nothing is offered, and the screen is shown as a dialog Collie cannot read. Optional.
         */
        readonly dialogRows?: readonly string[];
        /**
         * True for a harness that draws its dialogs where the box stands, between the same two rules. The
         * frame walk then finds a box on a dialog screen, so the modal cues read the whole screen, the
         * box rows included, as they do on a screen with no frame. A draft that looks like a list reads
         * as a modal then, and a modal is never free. Optional.
         */
        readonly dialogsInBox?: boolean;
        /**
         * True for a harness whose transcript echoes each sent prompt in its prompt row's shape: the prompt
         * glyph and the text, then the wrapped or later lines at `frame.continuationIndent`, a blank row
         * after it (Claude Code's `❯ ` echo, 2.1.309 and 2.1.310, 2026-10-25). The bridge's whole-screen cue
         * read over a found box then reads such a run above the box as blank: a long prompt wraps into rows
         * that line up like a pointed list, and a numbered list in the answer under it made the read strong,
         * so a send into a running turn was held instead of queued. The framed cue read (cues.ts
         * `readCuesFor`, the Surface's modal claim) reads such a run as blank too: Claude Code draws a queued
         * message over the box in the same shape, `❯ ` and its text, its wrapped or later lines and the
         * `ctrl+enter to send now` hint indented under it. A queued message of two rows or more (every walky
         * talky message) read as a pointed list of three rows, so the Surface claimed a modal at S2 and the
         * send ended `unknown(dialog_after_enter)` (browser leg case 16, 2.1.310, 2026-10-26). A run whose
         * first row is an option row (a number or a checkbox behind the glyph) stays in the read; the option
         * rows of a text's own list under its first row do not count (2.1.310, 2026-10-26). Optional.
         */
        readonly promptEchoes?: boolean;
        /**
         * Notices the harness draws above its live box while the box keeps the keys, each named by its
         * head row. A notice is that head, up to three continuation rows indented by two spaces, and one
         * row of `<digit>: <label>` keys, with only blank rows under it down to the box. Its keys act only
         * on a box that holds one digit, so no modal cue reads its rows, and a send whose whole text is one
         * of its keys takes the manual Send. Optional.
         */
        readonly notices?: readonly NoticeHead[];
        /**
         * Rows the harness may draw between a notice's key row and the box's top edge (`idle.notices`),
         * as regular expression sources, matched with trailing spaces cut. None may match a blank row.
         * The notice reader skips them as it skips blank rows, and every cue read leaves them out with
         * the notice. Any other row there is no notice. Read only beside `idle.notices`. Optional.
         */
        readonly noticeGaps?: readonly string[];
        /**
         * Other shapes of the same box, tried in order when `frame` finds none. A harness whose border
         * style the person can change (OMP) draws more than one. Each is a full frame as `frame` is.
         * The first shape that finds a box wins, so a shape that is easy to match goes last. Optional.
         */
        readonly frameAlternates?: readonly FrameLayout[];
        /**
         * The ghost text the harness paints after the cursor at the end of the draft (OMP's word
         * completion: `push` typed, `ed` painted after it), named by the exact foreground colours it is
         * painted in, each as `rgb(r,g,b)`. Every frame shape reads such a run as blank, but only when the
         * run is letters only, has no other attribute, stands last in the draft on the draft's last row,
         * and follows a visible draft character in another style. Any other run stays draft text, so a box
         * that shows more than was typed stops a send. Optional.
         */
        readonly inlineHint?: InlineHint;
    };
    readonly keys: {
        /**
         * The keys that send a text. Codex names Tab here: its Enter steers a running turn
         * (`enterWhileRunning`). In the file this is a list, or an object `{ "default": [...], "win32": [...] }`
         * for a harness whose key differs by platform; this field holds the default list.
         */
        readonly submit: readonly string[];
        /** The lists for the platforms that differ from `submit`, by `process.platform`. {@link forPlatform} applies them. Optional. */
        readonly submitByPlatform?: Readonly<Record<string, readonly string[]>>;
        /**
         * The keys that send a command or a text that starts with a reserved lead, when they are not
         * `submit`. Optional: without it a command takes `submit`. Codex names Enter: Tab completes in its
         * slash popup. Never Escape.
         */
        readonly commandSubmit?: readonly string[];
        readonly newline: readonly string[];
        readonly interrupt: readonly string[];
        /**
         * True when the interrupt key clears a draft in the box before it stops the turn (Ctrl+C in Grok,
         * Muse, Hermes and Cursor). A Stop on such a pane with a draft in the box is refused `draft_present`.
         * Optional: absent means the key leaves a draft alone.
         */
        readonly interruptClearsDraft?: boolean;
        /** One `key` press per typed character, plus `slack` more. Never Escape. */
        readonly clear: {
            readonly key: string;
            readonly slack: number;
        };
        /**
         * The one key that empties the box at a stroke where `clear` cannot (OMP 18.6.1 and 18.12.6: a
         * draft that starts with `->` or `=>` grows its queue label back after every Backspace; only
         * Ctrl+C empties it). Optional: without it a box `clear` leaves unchanged stays, as before.
         * SAFETY: such a key may quit the program when the box is already empty (OMP quits on a second
         * Ctrl+C within 500 ms of the first), so Collie presses it at most once per request, only after a
         * fresh read showed a draft in the box and the `clear` batches left it unchanged, and reads again
         * at once. Never on an empty box. Never Escape.
         */
        readonly clearAll?: {
            readonly key: string;
        };
        readonly navigation: {
            readonly up: string;
            readonly down: string;
            readonly confirm: string;
            readonly cancel: string;
        };
        /** What Enter does in a running turn. Absent when no lab run measured it: a send into a turn is then refused. */
        readonly enterWhileRunning?: EnterWhileRunning;
        /**
         * The key that queues a message for after the running turn, on a harness whose Enter does not
         * queue (`enterWhileRunning` is not `queues`). Optional: without it, a send into a turn is refused.
         * Never Escape and never Enter (what Enter does in a turn is `enterWhileRunning`). It may be the
         * submit key itself, on a harness whose submit key sends on an idle box and queues in a turn.
         */
        readonly queueKey?: string;
        /** The queue keys for the platforms that differ from `queueKey`, by `process.platform`. Optional. */
        readonly queueKeyByPlatform?: Readonly<Record<string, string>>;
        /**
         * How the harness draws a message it queued during a turn, when that is known: a row whose
         * `pattern` holds the text in the named group `text` (later rows of a wrapped text are indented),
         * and a `hint` row at most `hintGap` blank rows from the texts — under the last of them, or over
         * the first when `hintAbove` is set. Optional.
         */
        readonly queuedRow?: QueuedRow;
        /**
         * What the commit key does to a command entered while a turn runs ({@link CommandWhileRunning}).
         * Optional: without it a command in a turn is held by Collie and sent once the pane reads free.
         */
        readonly commandWhileRunning?: CommandWhileRunning;
        /** Where `commandWhileRunning` was measured: the versions and commands the lab ran. Optional, prose only. */
        readonly commandWhileRunningNote?: string;
        /**
         * The commands Collie never queues or holds from the phone while a turn runs (M56 spec 15 review):
         * each acts on the session as it stands (it ends, clears or swaps it), so a later turn is the wrong
         * one. Such a command in a turn is refused `turn_running`. A one-character entry (`!`) names every
         * line that starts with it; a longer one names the command word. Optional.
         */
        readonly neverHeld?: readonly string[];
        /**
         * The command words the harness runs at once while a turn runs, as the lab measured them: the
         * harness takes the command before its turn and acts on it, never as text that steers the turn
         * or waits for its end (OMP's `/goal`). Such a command in a turn goes in with the command keys
         * (`commandSubmit`, else `submit`) instead of being held, and is probed like every send into a
         * turn. Each entry is one command word that starts with a reserved lead (`/goal`), matched alone
         * or followed by a space (`/goal pause`, never `/goals`). Never a word in `neverHeld`. Optional:
         * without it every command in a turn takes `commandWhileRunning` or Collie's hold.
         */
        readonly commandsRunInTurn?: readonly string[];
        /** Where `commandsRunInTurn` was measured: the versions and commands the lab ran. Optional, prose only. */
        readonly commandsRunInTurnNote?: string;
        /**
         * The keys that steer a running turn: the text goes into the turn the agent runs now, read after
         * its current tool call (M69, lab 2026-10-23). Only on a harness whose Enter steers
         * (`enterWhileRunning: "steers"`), never Escape, never the queue key, and never without
         * `steerWitness`. Collie presses them only on a send the person marked as a steer
         * (`when: "steer"`); a plain send keeps the queue key. Optional: without it no send steers.
         */
        readonly steer?: readonly string[];
        /**
         * How the harness shows that a steer reached the turn, one or more ways ({@link SteerWitness}).
         * Required with `steer`, allowed only with it.
         */
        readonly steerWitness?: readonly SteerWitness[];
        /**
         * The pause between the text and the steer key, in ms (0 to 3000). Codex 0.164.0 reads a text
         * followed at once by Enter as a paste burst and takes the Enter as a line break (lab, 2026-10-23).
         * Allowed only with `steer`. Optional: no pause.
         */
        readonly steerDelayMs?: number;
    };
    readonly collapse: {
        /** The long-paste form as a regular expression source. Group `lines` is optional. */
        readonly pattern: string;
        /**
         * True when the harness keeps a pasted body registered under its chip after the chip is deleted,
         * and expands a later typed chip token into that body (OMP 18.6.1 and 18.12.6: a cleared `📄 #1`
         * leaks into `see 📄 #1 here`). A plain send, command, Add or Replace whose text holds a token
         * that matches `pattern` is then refused `reserved_lead` before any key. Optional: absent allows
         * the token as plain text. Collie's own pastes never carry the token in their text, so they pass.
         */
        readonly refuseLiteral?: boolean;
    };
    /**
     * The leads the harness reads as something other than text: a command (`/`), a shell line (`!`), or
     * a rewrite of the box (OMP re-inserts a newline after a bare `->` or `=>`, its yield-queue prefix,
     * so such a box can never be sent as typed or emptied by Backspace). A plain send of a text that
     * starts with one is refused `reserved_lead` before any key.
     */
    readonly reservedLeads: readonly string[];
    /**
     * For a lead in `reservedLeads` that has no command route either (a text that starts with it cannot
     * be typed at all): the sentence the refusal carries, which is true for this harness. Optional. A
     * lead with a note is refused in every writing mode, a Replace and a command included; a lead
     * without one keeps the generic line and its command route. Every key must be in `reservedLeads`.
     */
    readonly reservedLeadNotes?: Readonly<Record<string, string>>;
    readonly probe: {
        readonly char: string;
        readonly status: "verified" | "provisional";
        readonly note: string;
    };
    /** How a send writes its text (M56 spec 05). Optional: a profile without it is written as typed keys. */
    readonly paste?: {
        /** The harness takes a bracketed paste as text, so a send may paste where the multiplexer can. */
        readonly bracketed: boolean;
        /**
         * A harness that swallows a submit key sent too soon after the text (Muse, #507) names the pause,
         * in ms, a send waits after the write before the reads that can send it. Optional.
         */
        readonly settleMs?: number;
        /**
         * The harness takes ONE bracketed paste of a whole multi-line text and folds a long one into its
         * collapse form, whose `lines` group counts the paste's lines as {@link foldLines} says. Measured
         * per harness in the lab: where it is true and the multiplexer frames a paste itself (`pasteBlock`),
         * a send is one paste instead of a write per line, so a long dictation never grows the box past the
         * screen.
         */
        readonly block?: boolean;
        /**
         * What the collapse form's `lines` group counts on a whole paste (`block`): the line breaks
         * (`breaks`, Claude Code 2.1.304: 30 lines fold to `+29 lines`) or the lines (`lines`, opencode
         * 1.19.5 and 2.2.6: 30 lines fold to `[Pasted ~30 lines]`, one long line to `~1`). Optional, and
         * only with `block`: absent reads `breaks`.
         */
        readonly foldLines?: "breaks" | "lines";
        /**
         * The token the harness draws for an image file it takes off a whole-text paste, as a regular
         * expression source (Claude Code: `[Image #N]`). Optional, and only with `block`: without it, a
         * send that names an image file is not modelled, so such a box stays unproven. With `block`, this
         * token and the collapse pattern are read on the box with its white space taken out, so each
         * writes a space as a literal space, never `\s` or `[ ]`.
         */
        readonly image?: string;
    };
    /** How the bridge keeps an ask (M56 spec 08). Optional: a profile without it uses the default lifetime. */
    readonly ask?: {
        /** An ask older than this, in ms, is voided once the screen no longer shows it. */
        readonly lifetimeMs: number;
        /**
         * A regular expression source for the harness's own overflow row: the row a dialog taller than the
         * screen prints under its last option to say how many rows it hides. The reader never takes such a
         * row as part of an option's label. Optional: without it every row under an option is read as before.
         */
        readonly overflowRow?: string;
    };
    /**
     * Hook event name to what it is for the Surface: an `edge` forces a re-read, an `ask` carries one.
     * Empty for a harness with no hook Collie can install.
     */
    readonly hooks: Readonly<Record<string, HookKind>>;
    /**
     * What each edge is for the fold, and its timing (M56 spec 11). Optional: a profile without it maps
     * no event, so every edge only asks for a fresh read, with the default timing.
     */
    readonly edges?: EdgeProfile;
    /**
     * How the harness's permission hook holds a request for the phone (M56 spec 12). Optional: a
     * profile without it holds nothing, and every permission stays a screen ask.
     */
    readonly hold?: HoldProfile;
    /**
     * The events Collie writes into the harness's own hook file when a person asks for it
     * (`collie hooks install codex --native`, ADR 0197), each with the seconds that file gives Collie's
     * command. Each event is an `edge` in `hooks` and a `start`, `prompt`, `stop` or `end` in
     * `edges.events`; that edge kind also says the status the hook's beacon writes
     * ({@link nativeHookStatus}). Optional: a profile without it has no such install.
     */
    readonly nativeHooks?: Readonly<Record<string, number>>;
    /**
     * How the harness reads a file reference typed in its box (ADR 0203). Optional: a profile without it
     * has no proven form, and no client offers files for its panes.
     */
    readonly mention?: MentionProfile;
}

/**
 * The `mention` block (ADR 0203, ADR 0208): the text a harness's own file list writes into its box when a
 * person picks a file, and what Collie does when a send ENDS on one. On most harnesses the list stays open
 * for the last word of the box, and Enter then takes that list's highlight instead of sending. A profile
 * names the block only where the form, the end and the start are proven by recordings, named in `note`
 * (web/src/lib/surface/profiles/README.md, "File mentions", has the contract).
 */
export interface MentionProfile {
    /**
     * What the harness's own pick writes before the path (`@`), or `""` where it writes a plain path. 0 to 8
     * code points, never white space, a quote, a control character or a line or paragraph separator.
     */
    readonly lead: string;
    /**
     * The sign that opens the harness's own file list for the word at the cursor (`@`). 1 to 8 code points, the
     * same characters as `lead`. It equals `lead` where the pick writes the sign; Codex writes a plain path
     * (`lead: ""`) and still opens its list on `@`.
     */
    readonly opens: string;
    /**
     * How a path with white space is written: `double` wraps it as `lead"path"`; null means such a name
     * is not offered. A name with a `"` is never offered where quoting is on.
     */
    readonly quote: "double" | null;
    /**
     * What makes a send whose last word starts with `opens` safe. `submit`: the submit key ignores the
     * harness's list (it needs `idle.volatile.below.popups`, whose `submitIgnores` says so), so nothing
     * changes. `space`: the Send Protocol types one space after the text before the submit key, which closes
     * the list.
     */
    readonly end: "submit" | "space";
    /** Where the form and the end are proven: the recordings, a document, a test. */
    readonly note: string;
}

/**
 * The profile with this id, for a reader that serves one harness and needs its anchors whatever the
 * version (the frame module's callers). Throws when no file carries the id: such a reader ships with
 * its profile, so a missing one is a build mistake, not a state to handle.
 */
export function requireProfile(_id: string): Profile { return CLAUDE_PROFILE as unknown as Profile; }

const CLAUDE_PROFILE = {
    "id": "claude",
    "identity": {
        "binary": "claude",
        "versionCommand": ["claude", "--version"],
        "versionRegex": "\\d+\\.\\d+\\.\\d+",
        "viewerInFront": { "hostFlag": "--spawned-by" }
    },
    "versions": [
        {
            "range": "2.1.0 - 2.1.302",
            "status": "verified",
            "verifiedThrough": "2.1.302",
            "verifiedOn": "2026-10-17"
        }
    ],
    "idle": {
        "frame": {
            "top": { "pattern": "^─+(?:\\s+(?<label>.*[^\\s─-╿▁-▔‒-―].*?)\\s+─+)?$", "minCells": 8, "column": 0 },
            "prompt": { "pattern": "^(?:❯|!(?=\\s|$))(?:\\s?(?<draft>.+))?$", "column": 0 },
            "bottom": { "pattern": "^─+$", "minCells": 8, "column": 0 },
            "continuationIndent": 2,
            "maxDraftRows": 100,
            "maxTailRows": 60,
            "scroll": { "keeps": "tail", "rows": 100, "marker": "^↑ \\d+ more(?:\\s+─+\\s+\\S.*)?$" }
        },
        "frameAlternates": [
            {
                "walk": "interior",
                "top": { "pattern": "^─+$", "minCells": 8, "column": 0 },
                "prompt": { "pattern": "^  Paste code here if prompted > ?(?<draft>.*)$", "column": 2 },
                "bottom": { "pattern": "^", "column": 0, "maxColumn": 3, "open": true },
                "trailer": { "row": "^  Esc to cancel$", "hint": true },
                "continuationIndent": 0,
                "maxDraftRows": 40,
                "maxTailRows": 0,
                "answers": true,
                "newlineSubmits": true,
                "secret": { "mask": { "glyph": "*", "clear": 6, "cut": "…" } },
                "note": "The sign-in field of /login (Claude Code 2.1.325, lab 2026-11-15, claude--v2325-login-*.txt): under the rule, `Login`, the sign-in address wrapped at the pane's edge, then `Paste code here if prompted >` and `Esc to cancel`. The field shows each character as `*` but the last six (`***************ESTATE`), and a text longer than the row as `*` cut with `…`, with no space after `>`."
            },
            {
                "walk": "interior",
                "top": { "pattern": "^(?:Welcome to Claude Code v\\S+|\\.{3,}█.*\\.{3,})$", "column": 0 },
                "prompt": { "pattern": "^ Paste code here if prompted > ?(?<draft>.*)$", "column": 1 },
                "bottom": { "pattern": "^", "column": 0, "maxColumn": 31, "open": true },
                "continuation": "^ {31}(?<text>\\S+)$",
                "continuationIndent": 31,
                "maxDraftRows": 40,
                "maxTailRows": 0,
                "answers": true,
                "newlineSubmits": true,
                "secret": { "mask": { "glyph": "*", "clear": 6 }, "wrap": true },
                "note": "The sign-in field of Claude Code's FIRST RUN, an empty config folder (2.1.325, lab 2026-11-15, claude--v2325-first-run-*.txt): no rule, no `Login` title and no `Esc to cancel` (Esc does nothing there). Under the welcome art's dotted last row (or, below about 50 columns, the `Welcome to Claude Code v…` row, the art is not drawn), the sign-in address from column 0, then ` Paste code here if prompted >` from column 1. The same mask as /login, but a text longer than the row wraps under the label, 31 columns in, and is never cut; only the last row shows clear characters (`wrap`): 21 characters at 40 columns draw `********`, `********`, `STATE`."
            }
        ],
        "dialogRows": ["^Let's get started\\.$"],
        "dialogRowsNote": "Claude Code 2.1.325's first-run theme step (an empty config folder, lab 2026-11-15, claude--v2325-first-run-theme-*): `Let's get started.` over `Choose the text style that looks best with your terminal` and an unnumbered list, no footer, no key named, and Esc does nothing. The theme grammar (harness/claude/first-run-theme.ts) lifts it as a pointed list (a tap walks the pointer with Down or Up and sends Enter, measured live 2026-11-16); this row stays as the wider net, so a screen with these words and no list Collie reads still names a dialog, and the composer never types into it. `/theme` in a session draws the same list under a `Theme` title with `Enter to select · Esc to cancel` and no `Let's get started.`.",
        "signInRows": ["^Paste code here if prompted >"],
        "signInRowsNote": "Claude Code 2.1.325 draws its sign-in field after `Paste code here if prompted >`, on /login two columns in and on the first run one (lab 2026-11-15). The two layouts above read the two shapes and draw the card; this row is the wider net: a screen that ends near such a row and shows no ordinary input box keeps no draft and no line of what is sent there, whatever else is drawn around it.",
        "signInErrors": ["^OAuth error:"],
        "signInErrorsNote": "Claude Code 2.1.325 answers a code it did not take with `OAuth error: That code wasn't accepted…` where the field stood, then `Press Enter to retry.` (lab 2026-11-15, claude--v2325-login-bad-code--w61.txt). A code send that reads it ends refused (`code_rejected`) with those words.",
        "signInSettleMs": 15000,
        "signInSettleMsNote": "After a code is submitted Claude Code checks it with its server before it draws `Login successful` or the error (2026-11-16, Altan's run on the dev lane: a good code ended `unknown`, S2's 3 s were not enough). The screen between the two is not captured yet; this bound is a guess on the safe side, and only delays the receipt.",
        "placeholders": {
            "texts": ["Press up to edit queued messages", "Resend your message to try again"],
            "textsNote": "Claude Code 2.1.328 paints `Resend your message to try again` (a no-break space after the prompt marker) inside the empty box after a turn fails on an API error. It is faint on a styled read; on herdr-core the read is plain text, so only these exact words tell it from a draft (capture 2026-11-19, a refused connection). The text must match whole: the same words with more typed after them stay a draft.",
            "patterns": ["^Try \"[^\"]*\"$"],
            "patternsNote": "Live 2026-10-30, Claude Code 2.1.314 on herdr-core: the empty box rotates faint hints (`Try \"refactor <filepath>\"`, `Try \"fix lint errors\"`, `Try \"how do I log an error?\"`). herdr-core reads the screen as plain text, so the faint attribute is gone and the hint read as a draft; a walky talky delivery stayed held as draft present. The shape counts only on a read with no styling at all; on a styled read the faint attribute decides, so a typed `Try \"…\"` stays a draft. Fixture surface/claude--v2-1-314-placeholder-plain--w120 (plain text, as herdr-core reads it).",
            "sgr": 2,
            "anyText": true,
            "anyTextNote": "M78 spec 06, 2026-10-30: after a turn the empty box shows a faint prompt suggestion in free words (`cat hello.txt to verify`, `fix it`, `save it to docs/terminal-history.md`). No text, prefix or pattern names it; on herdr-core the faint attribute is gone and the suggestion read as a draft, so a send was refused draft_present. On a read with no styling the Send Protocol proves such a box by its probe: a suggestion is not in the input, so the probe character lands at the start of the box. Fixtures claude--done, claude--ghost-suggestion and the claude-lab--statusline-* set, stripped of SGR."
        },
        "volatile": {
            "above": { "maxRows": 6 },
            "below": {
                "maxRows": 8,
                "footerMaxRows": 8,
                "losesRows": true,
                "losesRowsNote": "Lab 2026-11-25, Claude Code 2.1.332 over tmux at 40, 56, 80 and 120 columns, and in every permission mode at 56: in a pane under 16 rows Claude gives the rows under its box to a draft that needs them, last row first, and draws them again once the box is empty. With a statusline (two rows under the box), at 14 and 15 rows the mode row goes when the box holds three rows; at 12 and 13 rows it goes at two and the statusline at three. With no statusline, the mode row goes at three rows in a 12 or 13 row pane. Live from the phone over Herdr on 1.30.1, a 218-character message into a 54 x 14 pane and a 67-character one (two rows, no scrolled box) into a 54 x 12 pane both ended typed_not_submitted (changed), keys probe, Backspace; with this rule both were sent. The statusline is the person's own text, so no hint pattern can name it. Fixtures bridge/surface/fixtures/claude--v2332-short-pane-*.",
                "hints": ["^\\s*You(?:'|’)ve used \\d+% of your (?:[\\w-]+ )*limit\\b.*$", "^\\s*tmux focus-events off\\b.*$", "^\\s*/rc(?: (?:active|connecting…|reconnecting|failed))?$"],
                "hintsNote": "Live check 2026-10-30, Claude Code 2.1.312 over tmux, 120 columns: a fresh pane draws `You've used 75% of your weekly limit · resets Nov 4, 2am (…) · /usage-credits to keep using Claude Code` under the footer, and drops it once the box grows to two rows. The rows under the box went from 2 to 1 and the send ended typed_not_submitted (changed). The pattern covers any percentage and any limit name (`weekly`, `5-hour`, `Opus weekly`); the tail after `limit` is free. Fixture claude--v2312-weekly-limit-row--w120. Lab 2026-11-01, Claude Code 2.1.316 over tmux (focus-events off, the tmux default), 100 columns: while a turn runs, Claude draws `tmux focus-events off · add 'set -g focus-events on' to ~/.tmux.conf and reattach for focus tracking` under the footer, and drops it once the box holds a draft of two paragraphs (the footer turns to `ctrl+g to edit in nano`). The rows under the box went from 2 to 1 and a two-paragraph send into the turn ended typed_not_submitted (changed); the same send with focus-events on, on an idle box, and over Herdr was sent. Fixtures bridge/surface/fixtures/claude--v2316-two-paragraphs-*--w100. Remote Control (2.1.319, issue 767, a field report, not a capture): Claude draws `/rc`, `/rc active`, `/rc connecting…`, `/rc reconnecting` or `/rc failed` as a row of its own under the footer and may draw or drop it while Collie types; the pattern matches that whole row and nothing longer, so the focused `/rc · enter to view` and a pointed `❯ /rc` still count. Fixture claude--v2319-rc-footer-idle--w100 (built). Live check 2026-11-13, Claude Code 2.1.323 over tmux, 100 columns, `claude --remote-control`: the pill is right-aligned in the footer, `/rc active` (`/rc` after five sightings), and shares the mode row when it fits or takes a row of its own under a full-width notice, so the rows under the box move between one and three on their own; the pattern is right for the own-row form, spaces and all. Dialogs draw no footer, so no pill stands under one. Fixtures claude--v2323-rc-on-*.",
                "footerRowsNote": "Field case 2026-11-13, Claude Code 2.1.323 over Herdr, lane 8788: a send went into a running turn while the session resumed a background agent (SendMessage, 17:38:02.055Z, inside the 2.5 s S1 window that began at about 17:38:02.0Z). The agents panel under the box gained a `◯` row, the rows under the box no longer matched S0's count, and the send ended typed_not_submitted (changed) with the text in the box. The panel's rows (`chrome: true`) add, drop and redraw on their own while the box keeps the keys, so the Send Protocol leaves them out of its count, but only inside a panel the frame walk accepted: a blank row over `● main`, then only panel rows to the bottom. The mode row's `↓ to view` hint (tasks-view-hint) is no chrome. Repro bridge/surface/protocol.test.ts, \"the agents panel under the box is chrome\".",
                "footerRows": [
                    { "name": "agents-panel-main", "pattern": "^\\s*(?:❯\\s+)?[●⏺]\\s+main(?:\\s.*)?$", "chrome": true },
                    { "name": "agents-panel-agent", "pattern": "^\\s*(?:❯\\s+)?◯\\s+\\S.*$", "chrome": true },
                    { "name": "agents-panel-more", "pattern": "^\\s*↓ \\d+ more$", "chrome": true },
                    { "name": "agents-panel-manage-hint", "pattern": "^\\s*↓ to manage$", "chrome": true },
                    { "name": "tasks-view-hint", "pattern": "^\\s*(?:⏵⏵|⏸|\\?)\\s.*\\s·\\s↓ to view(?:\\s·\\s|$)" }
                ],
                "edgeGap": {
                    "rows": 1,
                    "statusRow": "^\\s*(?:(?:⏵⏵|⏸) (?:manual mode|auto mode|plan mode|accept edits|bypass permissions) on(?: \\(shift\\+tab to cycle\\))?|\\? for shortcuts)(?: · (?:\\? for shortcuts|↓ to (?:manage|view)|← (?:\\d+ agents?|for agents)|\\d+ (?:shells?|background tasks?)|/tasks to see subagents|esc to interrupt))*$"
                },
                "edgeGapNote": "Issue 885: a statusLine that prints an empty line, or has not printed yet, leaves one blank row under the box over the mode row and the agents panel; the gap holds only when the mode row alone stands under it. Evidence: web/src/fixtures/panes/README.md (Claude Code 2.1.333 agents panel) and ADR 0048, addendum 2026-12-01.",
                "otherScreens": [
                    { "name": "agents screen", "pattern": "^\\s*enter to return(?:\\s·\\s|$)" },
                    { "name": "agent view", "pattern": "^\\s*(?:❯\\s+)?◯\\s+main$" },
                    { "name": "agents panel", "pattern": "^\\s*enter to view · x to stop(?: · ctrl\\+x ctrl\\+k to stop all agents)?$" }
                ],
                "otherScreensNote": "agent view: Claude Code 2.1.333 (lab 2026-12-01, issue 879). Enter on an agents panel row opens that agent's own full-screen view with a box of its own; its panel draws the main session hollow (`◯ main`), where the conversation's panel draws `● main`. Fixtures claude--v2-1-333-agent-view-*. agents panel: the mode row with an agent picked in the conversation's panel (two Downs from the box); Enter opens that agent's view and x stops it, so the keys do not reach the box. Fixture claude--v2-1-333-agents-panel-agent-picked--w120.",
                "commandList": {
                    "pointer": "^ {1,4}❯ (?<command>[/…]\\S+)(?: +\\S.*)?$",
                    "entry": "^ {2,6}(?<command>[/…]\\S+)(?: +\\S.*)?$",
                    "wrapped": "^ {8,}\\S"
                }
            }
        },
        "stoppedRows": [
            "^\\s*⎿\\s+Interrupted · What should Claude do instead\\?\\s*$"
        ],
        "notices": [
            { "head": "^✦ (?:Heads up|You should know) ·(?:\\s|$)", "body": true },
            { "head": "^[●⏺] How is Claude doing this session\\? \\(optional\\)$" },
            { "head": "^[●⏺] Can Anthropic look at your session transcript to help us improve Claude Code\\?$", "letters": true },
            { "head": "^✦ Dismissed\\.(?=\\s|$)" }
        ],
        "promptEchoes": true,
        "noticeGaps": [
            "^ +You've used \\d{1,3}% of your [\\w -]+ limit(?: ·|$)",
            "^ +\\d+ tokens$",
            "^ +\\d{1,3}% until auto(?:-[\\w…]*)?$",
            "^ *new task\\? /clear to save \\d{1,3}(?:\\.\\d)?[km]? tokens$",
            "^ *(?:new task\\? /clear to save \\d{1,3}(?:\\.\\d)?[km]? tokens · )?✔ Update installed · (?:Restart to (?:update|apply)|/restart to apply)$"
        ]
    },
    "keys": {
        "submit": ["Enter"],
        "newline": ["ctrl+j"],
        "interrupt": ["Escape"],
        "clear": { "key": "Backspace", "slack": 16 },
        "navigation": {
            "up": "Up",
            "down": "Down",
            "confirm": "Enter",
            "cancel": "Escape"
        },
        "enterWhileRunning": "queues",
        "commandWhileRunning": "queues",
        "commandWhileRunningNote": "Lab 2026-10-16: measured on Claude Code 2.1.301 with /help only (queued as a row above the box, ran after the turn).",
        "neverHeld": ["/clear", "/exit", "/quit", "/logout", "/resume", "/branch", "!"],
        "queuedRow": {
            "pattern": "^\\s*❯ (?<text>\\S.*?)\\s*$",
            "hint": "^\\s*(?:ctrl\\+enter|ctrl\\+x ctrl\\+s) to send now\\s*$",
            "hintGap": 1
        }
    },
    "collapse": {
        "pattern": "\\[Pasted text #(?<n>\\d+)(?: \\+(?<lines>\\d+) lines)?\\]"
    },
    "reservedLeads": ["/", "!", "@"],
    "probe": {
        "char": "⌁",
        "status": "verified",
        "note": "M56 spec 01 lab, 2026-10-15: inert after the type and after Backspace in every dialog without a text field, on Herdr, tmux and zellij; fallback ¤"
    },
    "paste": {
        "bracketed": true,
        "block": true,
        "image": "\\[Image #\\d+\\]",
        "imageNote": "Lab 2026-10-21, Claude Code 2.1.305 over herdr: a whole-text paste loses each piece (cut at a newline, and at a space before an absolute path) that is an existing .png/.jpg/.jpeg/.gif/.webp file at an absolute path, any case; each shows as `[Image #N]` before the rest, and the kept pieces are joined by newlines. A missing file, a .txt, a file without extension, a `~/` or a relative path, and a path with words after it stay text. Lab 2026-10-30, Claude Code 2.1.312 over tmux: the path is attached only when it is the WHOLE paste (`[Image #1]`); a path among other text stays text, cut onto a row of its own after the space, and a fold counts every typed line break (42 lines with a path: `+41 lines`; one 900-character line with the path: `[Pasted text #1]`). The compare takes both forms (`WholePaste.literal`), after the field case of 2026-10-29 where a two-paragraph message with the path was typed and never submitted.",
        "blockNote": "Lab 2026-10-20, Claude Code 2.1.304 over herdr: one bracketed paste of the whole text folds to `[Pasted text #N +M lines]`, M the line breaks (60 lines: +59; 30 short lines: +29); 3 short lines land literally; a 700-word line folds to `[Pasted text #N]`."
    },
    "ask": {
        "lifetimeMs": 5000,
        "overflowRow": "^[↑↓]\\s*\\d+\\s+more\\s+lines?\\b",
        "overflowRowNote": "The row a permission dialog taller than the screen shows under its last option (`↑ 20 more lines`, field report 2026-11-25). Claude Code's exact words are not confirmed by a capture, so this matches the shape loosely: an up or down arrow, a number, `more line` or `more lines`. A row of another shape stays part of the option's label."
    },
    "hooks": {
        "SessionStart": "edge",
        "UserPromptSubmit": "edge",
        "Stop": "edge",
        "SessionEnd": "edge",
        "Notification": "edge",
        "PermissionRequest": "ask",
        "PostToolUse": "edge"
    },
    "edges": {
        "rereadMs": 700,
        "settleMs": 1500,
        "events": {
            "SessionStart": "start",
            "UserPromptSubmit": "prompt",
            "Stop": "stop",
            "SessionEnd": "end",
            "Notification:permission_prompt": "dialog",
            "Notification:elicitation_dialog": "dialog",
            "Notification:idle_prompt": "reread",
            "PostToolUse": "tool"
        }
    },
    "hold": {
        "event": "PermissionRequest",
        "toolEvent": "PostToolUse",
        "limitMs": 290000,
        "hookTimeoutS": 300,
        "minVersion": "2.0.45",
        "inputShown": ["command", "file_path", "notebook_path", "url", "pattern", "path", "query"],
        "inputDetails": {
            "Bash": { "flags": ["dangerouslyDisableSandbox", "run_in_background"] },
            "Write": { "body": ["content"] },
            "Edit": { "body": ["new_string"] },
            "NotebookEdit": { "body": ["new_source"] }
        },
        "screenOnly": ["AskUserQuestion", "ExitPlanMode"],
        "headers": {
            "Bash": ["Bash command", "Bash"],
            "Write": ["Create file"],
            "Edit": ["Edit file"],
            "WebFetch": ["Fetch"]
        },
        "agentMark": "·\\s*from the\\s*(.*?)(?:\\s+agent)?\\s*$",
        "options": [
            { "label": "Yes", "decision": "allow" },
            { "label": "No", "decision": "deny" }
        ],
        "decisions": [
            { "match": "^Yes$", "decision": "allow" },
            { "match": "^No(?:\\b|$)", "decision": "deny" }
        ],
        "decidedLine": "Allowed by PermissionRequest hook",
        "deniedLine": "(?:Denied by PermissionRequest hook|Interrupted · What should Claude do instead\\?)",
        "denyMessage": "The person denied this from Collie."
    },
    "mention": {
        "lead": "@",
        "opens": "@",
        "quote": "double",
        "end": "space",
        "note": "Recorded on Claude Code 2.1.336 with scripts/mention-proof.ts (ADR 0208), no model turn. Form: Tab on Claude's own @ list writes @path relative to the project folder (claude--v2-1-336-at-picked--w120.txt) and @\"path\" for a name with white space (claude--v2-1-336-at-picked-spaced--w120.txt). End: a text that ends on the form, written as one bracketed paste, leaves the list open (claude--v2-1-336-at-ends-on-form--w120.txt, claude--v2-1-336-at-ends-on-form-spaced--w120.txt), and one space closes it and leaves the text as it was (claude--v2-1-336-at-ends-on-form-space--w120.txt, claude--v2-1-336-at-ends-on-form-spaced-space--w120.txt). Start: @ at the start opens the same list (claude--v2-1-336-at-start--w120.txt, claude--v2-1-336-at-start-space--w120.txt); reservedLeads keeps @, so such a text goes as a command, and the space goes in for a command too. The list: claude--v2-1-336-at-popup--w120.txt and claude--v2-1-336-at-popup--w60.txt. 2.1.336 is above the verified range."
    }
};

export { type EdgeProfile, type HoldProfile };
