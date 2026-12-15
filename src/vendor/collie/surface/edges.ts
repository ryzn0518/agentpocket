// Extracted from AltanS/collie (MIT), d7d7ca2. See licenses/collie-MIT.txt.
/**
 * What one edge is for the fold.
 *  - `prompt`: a prompt went in, so a turn runs. It opens a running block and may close a receipt.
 *  - `stop`: the turn says it ended. A drift witness and a closing edge: the turn moves to idle only
 *    when the screen agrees.
 *  - `dialog`: the harness asks the person something. It opens a modal block until the screen lifts
 *    the ask, or a block end.
 *  - `start`: a session started in the pane. A closing edge.
 *  - `end`: the session ended, or its hook source is gone. A closing edge.
 *  - `reread`: nothing but "read the screen again".
 *  - `tool`: a tool finished (M56 spec 12). For the fold it is a `reread`; a hook-held permission
 *    reads it as the effect of an answer.
 */
export const EDGE_KINDS = ["prompt", "stop", "dialog", "start", "end", "reread", "tool"] as const;

export type EdgeKind = (typeof EDGE_KINDS)[number];

/** A profile's edge block, as the fold and the runtime read it. */
export interface EdgeProfile {
    /** The ms an edge waits before its fresh read. */
    readonly rereadMs: number;
    /** The ms a running edge stays younger than the settle time. */
    readonly settleMs: number;
    /** Hook event name (or `Event:detail`) to edge kind. */
    readonly events: Readonly<Record<string, EdgeKind>>;
}
