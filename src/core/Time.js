// Accumulating 120 Hz ticks for a five-minute match can drift by fractions
// of a nanosecond. Use this only for elapsed-time boundaries, never for IDs,
// ordering packets or equating timestamps from different clock domains.
export const TIME_EPS = 1e-9;
export const MS_EPS = TIME_EPS * 1000;

export function tickDown(seconds, dt) {
  const remaining = seconds - dt;
  // Keep genuine overshoot for fractional automatic-fire intervals.
  return Math.abs(remaining) <= TIME_EPS ? 0 : remaining;
}
