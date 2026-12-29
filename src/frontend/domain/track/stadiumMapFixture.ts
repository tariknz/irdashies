import type { LmuTrackMap } from '@irdashies/types';

/**
 * A map for tests: two straights joined by two half circles, each an eighth of
 * the lap, starting halfway down a straight. The bends run from 3/16 to 5/16
 * and from 11/16 to 13/16 of the lap.
 */
export const stadiumMap = (lapM: number, points = 512): LmuTrackMap => {
  const bendM = lapM / 8;
  const straightM = (lapM - 2 * bendM) / 2;
  const radiusM = bendM / Math.PI;
  const at = (distanceM: number) => {
    const half = distanceM >= lapM / 2 ? 1 : 0;
    const side = half ? -1 : 1;
    const alongM = distanceM - (half * lapM) / 2;
    let x = alongM;
    let y = -radiusM;
    if (alongM > straightM / 2 + bendM) {
      x = straightM - (alongM - bendM);
      y = radiusM;
    } else if (alongM > straightM / 2) {
      const angle = (alongM - straightM / 2) / radiusM;
      x = straightM / 2 + Math.sin(angle) * radiusM;
      y = -Math.cos(angle) * radiusM;
    }
    return { x: side * x, y: side * y };
  };
  return {
    orientation: 'lmu-north-v2',
    active: {
      inside: 'M0,0 Z',
      outside: 'M0,0 Z',
      trackPathPoints: Array.from({ length: points }, (_, i) =>
        at((i / points) * lapM)
      ),
      totalLength: (lapM * (points - 1)) / points,
    },
    startFinish: {
      line: 'M0,-30 L0,30',
      point: { x: 0, y: -radiusM, length: 0 },
      direction: 'anticlockwise',
    },
  };
};
