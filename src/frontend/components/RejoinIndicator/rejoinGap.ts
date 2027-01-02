import {
  CarLeftRight,
  TrackLocation,
  type RejoinIndicatorConfig,
  type RelativeGapsSnapshot,
  type TrackStateSnapshot,
} from '@irdashies/types';

export type RejoinGap = (
  | { status: 'clear'; seconds: number | null }
  | { status: 'stop' | 'caution'; cars: number; seconds: number }
  | { status: 'unknown' }
) & { arrivals?: readonly number[] };

export type GapSettings = Pick<
  RejoinIndicatorConfig,
  'careGap' | 'stopGap' | 'displayMode'
>;

export const findOpening = (
  arrivals: number[],
  { careGap, stopGap, displayMode }: GapSettings
): RejoinGap => {
  // Class-specific reference laps can put arrival times in a different
  // order from track position. Sort only our local list of seconds.
  arrivals.sort((a, b) => a - b);
  const markerData = displayMode === 'closing-bar' ? { arrivals } : undefined;
  const first = arrivals[0];
  if (first === undefined || first >= careGap) {
    return { status: 'clear', seconds: first ?? null, ...markerData };
  }

  // Each car closer than careGap to the previous one extends the wait.
  let cars = 1;
  while (
    cars < arrivals.length &&
    arrivals[cars] - arrivals[cars - 1] < careGap
  ) {
    cars++;
  }
  return {
    status: first < stopGap ? 'stop' : 'caution',
    cars,
    seconds: arrivals[cars - 1],
    ...markerData,
  };
};

export type RejoinTraffic = Pick<
  TrackStateSnapshot,
  | 'sessionNum'
  | 'carIdxTrackSurface'
  | 'carIdxOnPitRoad'
  | 'carLeftRight'
  | 'privateQualifying'
>;

export function getRejoinGap(
  gaps: RelativeGapsSnapshot,
  traffic: RejoinTraffic,
  playerIndex: number,
  paceCarIdx: number,
  settings: GapSettings,
  hiddenCars?: ReadonlySet<number>
): RejoinGap | null {
  if (
    traffic.privateQualifying ||
    gaps.sessionNum !== traffic.sessionNum ||
    gaps.focusCarIdx !== playerIndex ||
    gaps.relativePcts[playerIndex] !== 0
  )
    return null;

  const arrivals: number[] = [];
  let hasOpponent = false;
  for (let i = 0; i < gaps.relativePcts.length; i++) {
    const surface = traffic.carIdxTrackSurface[i];
    if (
      i === playerIndex ||
      i === paceCarIdx ||
      hiddenCars?.has(i) ||
      traffic.carIdxOnPitRoad[i] ||
      surface === TrackLocation.InPitStall ||
      !(surface > TrackLocation.NotInWorld)
    )
      continue;

    const position = gaps.relativePcts[i];
    if (position == null || !Number.isFinite(position))
      return { status: 'unknown' };
    hasOpponent = true;
    if (position > 0) continue;

    const delta = gaps.deltas[i];
    if (delta == null || !Number.isFinite(delta)) return { status: 'unknown' };
    arrivals.push(Math.abs(delta));
  }

  // The timing line can be crossed while a car still overlaps the player.
  const alongside = traffic.carLeftRight > CarLeftRight.Clear;
  if (!hasOpponent && !alongside) return null;
  const opening = findOpening(arrivals, settings);
  if (!alongside) return opening;
  if ('cars' in opening) return { ...opening, status: 'stop' };

  // Keep the final Hold unchanged until the spotter reports clear.
  const cars = traffic.carLeftRight >= CarLeftRight.CarLeftRight ? 2 : 1;
  return { ...opening, status: 'stop', cars, seconds: 0 };
}
