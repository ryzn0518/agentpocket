type Point = { pageX: number; pageY: number; timestamp: number };

// Coordinates are in logical points. Decide the direction once, before a
// vertical scroll can turn into a back gesture halfway through a drag.
export function startBackSwipe(
  { pageX, pageY, timestamp }: Point,
  width: number,
) {
  if (pageX < 0 || pageX > 28) return null;
  const threshold = Math.min(112, width * 0.25);
  let tracking = false;
  let cancelled = false;

  function move(point: Point) {
    const dx = point.pageX - pageX;
    const dy = Math.abs(point.pageY - pageY);
    if (!tracking && Math.max(Math.abs(dx), dy) < 8) return 0;
    if (dx <= 0 || dx < dy * (tracking ? 1 : 1.5)) cancelled = true;
    if (cancelled) return 0;
    tracking = true;
    return Math.min(1, dx / threshold);
  }

  return {
    move,
    finish(point: Point) {
      const progress = move(point);
      const elapsed = point.timestamp - timestamp;
      const dx = point.pageX - pageX;
      return (
        progress === 1 ||
        (progress > 0 && dx >= 48 && elapsed > 0 && dx / elapsed >= 0.55)
      );
    },
  };
}
