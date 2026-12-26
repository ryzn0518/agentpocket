// Extracted from AltanS/collie (MIT), d7d7ca2. See licenses/collie-MIT.txt.
/**
 * A grapheme segmenter, or `null` on an engine without `Intl.Segmenter` (Firefox <125, Safari
 * <14.1). Callers in the main chunk must fall back to per-code-point iteration rather than
 * constructing one at module evaluation, which would white-screen the whole PWA at boot.
 */
export function graphemeSegmenter(): Intl.Segmenter | null {
    if (globalThis.Intl === undefined)
        return null;
    if (!("Segmenter" in Intl) || Intl.Segmenter === undefined)
        return null;
    return new Intl.Segmenter(undefined, { granularity: "grapheme" });
}
