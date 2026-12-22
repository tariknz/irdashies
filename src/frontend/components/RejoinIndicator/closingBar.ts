import type { RejoinGap } from './rejoinGap';

// Start filling before the caution threshold. A zero countdown fills both sides.
const barHorizon = (careGap: number) => Math.max(1, careGap * 2);

const barPosition = (seconds: number, horizon: number) =>
  Math.round(Math.max(0, 1 - seconds / horizon) * 100);

export function getClosingBarWidth(gap: RejoinGap, careGap: number): number {
  if (!('seconds' in gap) || gap.seconds === null) return 0;
  return barPosition(gap.seconds, barHorizon(careGap));
}

export function getClosingBarMarkers(
  gap: RejoinGap,
  careGap: number
): number[] {
  const horizon = barHorizon(careGap);
  // The spotter can still report overlap after the last timed car passes.
  const markers = 'seconds' in gap && gap.seconds === 0 ? [100] : [];
  for (const seconds of gap.arrivals ?? []) {
    if (seconds > horizon) break;
    const position = barPosition(seconds, horizon);
    if (position !== markers.at(-1)) markers.push(position);
  }
  return markers;
}
