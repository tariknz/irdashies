import { CarLeftRight, TrackLocation } from '@irdashies/types';
import type { DemoCarSide } from './timeline';

export const DEMO_OVERLAP_M = 5;

export function demoSpotter(
  playerCarIdx: number,
  paceCarIdx: number,
  trackLength: number,
  carLapDistPcts: readonly number[],
  carTrackSurfaces: readonly number[],
  carOnPitRoad: readonly boolean[],
  sides: readonly (DemoCarSide | undefined)[]
): CarLeftRight {
  const playerPct = carLapDistPcts[playerCarIdx];
  if (playerPct === undefined || playerPct < 0 || carOnPitRoad[playerCarIdx]) {
    return CarLeftRight.Off;
  }
  let left = 0;
  let right = 0;
  for (let carIdx = 0; carIdx < carLapDistPcts.length; carIdx += 1) {
    const pct = carLapDistPcts[carIdx];
    if (
      carIdx === playerCarIdx ||
      carIdx === paceCarIdx ||
      pct < 0 ||
      carOnPitRoad[carIdx] ||
      carTrackSurfaces[carIdx] === TrackLocation.NotInWorld
    ) {
      continue;
    }
    let delta = pct - playerPct;
    if (delta > 0.5) delta -= 1;
    else if (delta < -0.5) delta += 1;
    if (Math.abs(delta * trackLength) >= DEMO_OVERLAP_M) continue;
    if ((sides[carIdx] ?? (carIdx % 2 === 0 ? 'left' : 'right')) === 'left') {
      left += 1;
    } else {
      right += 1;
    }
  }
  if (left > 0 && right > 0) return CarLeftRight.CarLeftRight;
  if (left > 1) return CarLeftRight.Cars2Left;
  if (right > 1) return CarLeftRight.Cars2Right;
  if (left === 1) return CarLeftRight.CarLeft;
  if (right === 1) return CarLeftRight.CarRight;
  return CarLeftRight.Clear;
}
