import { useDriverRelatives, type Standings } from '@irdashies/domain';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';

const useLiveCarBehindGap = (playerIndex: number | undefined): number => {
  const drivers = useDriverRelatives({ buffer: 3 });
  let carBehind: Standings | undefined;
  if (playerIndex !== undefined && drivers?.length) {
    const playerArrIndex = drivers.findIndex((d) => d.carIdx === playerIndex);
    if (playerArrIndex >= 0) {
      carBehind = drivers
        .slice(playerArrIndex + 1)
        .find((d) => d.onTrack !== false && !d.onPitRoad);
    }
  }
  return Math.abs(carBehind?.delta ?? Number.POSITIVE_INFINITY);
};

export const useCarBehindGap = demoable(useLiveCarBehindGap);
