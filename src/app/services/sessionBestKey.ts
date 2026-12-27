import type { Driver, Session, SessionBestKey } from '@irdashies/types';

export const sessionBestCarKey = (
  driver: Pick<Driver, 'CarModel' | 'CarPath'>
): string =>
  driver.CarModel ? `model:${driver.CarModel}` : `path:${driver.CarPath}`;

export const sessionBestKeyOf = (
  trackId: number,
  carKey: string,
  trackConfigName: string
): SessionBestKey => {
  const carRef = `${carKey}@${trackConfigName}`;
  return { id: `${trackId}:${carRef}`, trackId, carRef };
};

export const sessionBestKeyForSession = (
  session: Session | undefined
): SessionBestKey | null => {
  const weekend = session?.WeekendInfo;
  const trackId = weekend?.TrackID ?? -1;
  const playerCarIdx = session?.DriverInfo?.DriverCarIdx ?? -1;
  const player = (session?.DriverInfo?.Drivers ?? []).find(
    (driver) => driver?.CarIdx === playerCarIdx
  );
  if (!player || trackId <= 0) return null;
  return sessionBestKeyOf(
    trackId,
    sessionBestCarKey(player),
    weekend?.TrackConfigName ?? ''
  );
};
