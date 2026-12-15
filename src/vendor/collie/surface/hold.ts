// Extracted from AltanS/collie (MIT), d7d7ca2. See licenses/collie-MIT.txt.
/** The decision a person's tap stands for. */
export type HoldDecision = "allow" | "deny";

/** A label pattern and the decision it stands for. */
export interface HoldDecisionRule {
    /** A regular expression source, tested against the option label the screen shows. */
    readonly match: string;
    readonly decision: HoldDecision;
}

/** One option the bridge offers when the screen shows no dialog (a subagent's request). */
export interface HoldOption {
    readonly label: string;
    readonly decision: HoldDecision;
}

/**
 * More of one tool's input the card must show (profile field `hold.inputDetails`, by tool name).
 * `flags`: input keys that change what the tool may do (a sandbox switch, a background run). Each one
 * present shows on its own line with its value. `body`: input keys of the text a tool writes. Each
 * one present shows its size and its start.
 */
export interface HoldInputDetail {
    readonly flags: readonly string[];
    readonly body: readonly string[];
}

/** How a harness holds a permission (profile field `hold`). */
export interface HoldProfile {
    /** The hook event that holds. */
    readonly event: string;
    /** The event that says a tool finished, the edge that ends a "Sent" card. */
    readonly toolEvent: string;
    /** The most ms the bridge holds one request. Below the hook timeout. */
    readonly limitMs: number;
    /** The timeout, in seconds, the install writes on the hook entry. */
    readonly hookTimeoutS: number;
    /** The first harness version that runs the hold event. The install refuses an older one. */
    readonly minVersion: string;
    /** The keys of the tool input shown on the card, first present wins. */
    readonly inputShown: readonly string[];
    /** More input to show for some tools, by tool name. */
    readonly inputDetails: Readonly<Record<string, HoldInputDetail>>;
    /** Tools whose dialog the hook cannot answer: the screen answers them through keys. */
    readonly screenOnly: readonly string[];
    /**
     * The header a permission dialog shows for each tool, by tool name. A hold adopts a dialog only
     * when the header names its own tool. A tool with no entry never adopts: its hold card answers it.
     */
    readonly headers: Readonly<Record<string, readonly string[]>>;
    /**
     * A regular expression source for the header's subagent mark. It shows exactly on a subagent's
     * dialog, and its first group is the subagent's type, which must equal the request's.
     */
    readonly agentMark: string;
    /** The options when no dialog is on the screen. */
    readonly options: readonly HoldOption[];
    /** The rules that map a screen label to a decision, first match wins. */
    readonly decisions: readonly HoldDecisionRule[];
    /** A regular expression source for the screen line that says an allow took effect. */
    readonly decidedLine: string;
    /**
     * The same for a deny. On Claude Code 2.1.301 a deny that stops the turn prints the same line as a
     * No at the desk: the two cannot be told apart on the screen, and they do the same thing.
     */
    readonly deniedLine: string;
    /** The message a deny carries back to the agent. */
    readonly denyMessage: string;
}
