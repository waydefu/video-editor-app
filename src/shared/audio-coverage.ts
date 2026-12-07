export interface TimelineInterval {
  startMs: number;
  endMs: number;
}

/**
 * Returns the parts of `span` that no `covered` interval overlaps, dropping
 * pieces shorter than `minimumMs`. Used so silent-clip auto-dub only fills
 * gaps instead of stacking a second copy of the music under existing BGM.
 */
export function uncoveredIntervals(
  span: TimelineInterval,
  covered: readonly TimelineInterval[],
  minimumMs: number,
): TimelineInterval[] {
  const clipped = covered
    .map((interval) => ({
      startMs: Math.max(span.startMs, interval.startMs),
      endMs: Math.min(span.endMs, interval.endMs),
    }))
    .filter((interval) => interval.endMs > interval.startMs)
    .sort((left, right) => left.startMs - right.startMs);
  const gaps: TimelineInterval[] = [];
  let cursor = span.startMs;
  for (const interval of clipped) {
    if (interval.startMs > cursor) gaps.push({ startMs: cursor, endMs: interval.startMs });
    cursor = Math.max(cursor, interval.endMs);
  }
  if (cursor < span.endMs) gaps.push({ startMs: cursor, endMs: span.endMs });
  return gaps.filter((gap) => gap.endMs - gap.startMs >= minimumMs);
}
