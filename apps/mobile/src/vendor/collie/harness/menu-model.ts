// Extracted from AltanS/collie (MIT), d7d7ca2. See licenses/collie-MIT.txt.
// The MENU MODEL — the harness-NEUTRAL payload of a `menu` Block.
//
// A "menu" is the generic modal contract: a full-screen picker no specific dialog grammar owns
// (Claude's `/model` picker and its kin), driven ENTIRELY by the keys the screen printed in its own
// footer. Any adapter can produce one; the renderer (components/menu-block.tsx) and the race guard
// (lib/menu-action.ts) are written against these types alone, never against a harness's internals.
//
// Types + the pure identity comparators — no detection, no keys, no harness conventions. The shared
// derivation helpers live in menu-hints.ts; Claude's reference detector is harness/claude/menu.ts;
// the ban on synthesised digits is .adr/0009. This module imports nothing, so `lib/blocks.ts` can
// re-export it without a cycle.
/** One footer-named action, up-levelled into a tappable button. */
export interface MenuAction {
    /** The footer's own verb phrase, sentence-capitalised ("set as default" → "Set as default"), or the
     *  words of a row inside the region that says what the key does now (Claude's "Esc will approve …"). */
    label: string;
    /** The keys to send — always exactly the key the footer named, never a digit an adapter inferred. */
    keys: string[];
    /** The Esc segment: renders as the de-emphasised/ghost control rather than a peer action. Dropped
     *  when a row inside the region says Esc commits something. */
    cancel?: boolean;
}
