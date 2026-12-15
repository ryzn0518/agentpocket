// Extracted from AltanS/collie (MIT), d7d7ca2. See licenses/collie-MIT.txt.
/** Display columns `start` (inclusive) to `end` (exclusive) of every row of a bound region. A type
 *  literal, not an interface, so it is a plain JSON value wherever one is expected (the audit line). */
export type ColumnRange = {
    start: number;
    end: number;
};
