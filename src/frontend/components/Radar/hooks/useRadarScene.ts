import { useMemo } from 'react';
import {
  sessionBarSelectors,
  useRadarSelector,
  useSessionBarSelector,
  useSessionDrivers,
  useSessionLeagueHiddenDrivers,
  useSessionStore,
  useTrackLength,
} from '@irdashies/context';
import {
  buildTrackGeometry,
  getTrackPathData,
  useSessionTrackDrawing,
  type TrackGeometry,
} from '@irdashies/domain/track';
import type { RadarConfig, RadarSnapshot } from '@irdashies/types';
import { colorNumToHex } from '@irdashies/utils/colors';
import { resolveCarSize, type CarSize } from '@irdashies/domain/radar/carSizes';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';
import type {
  RadarCarAppearance,
  RadarFrame,
} from '../components/RadarDisplay';
import { selectRadarCars } from '../radarModel';
import { paler, rivalFill, textColorFor } from '../radarColors';

export interface RadarScene {
  snapshot: RadarSnapshot;
  frame: RadarFrame;
  appearance: ReadonlyMap<number, RadarCarAppearance>;
  geometry: TrackGeometry | null;
  focusSize: CarSize;
  metric: boolean;
  trackType: string | undefined;
}

export const radarCustomFill = (settings: RadarConfig): string =>
  colorNumToHex(settings.rivalCustomColor ?? undefined) ??
  paler(colorNumToHex(settings.playerColor) ?? '#ffffff');

const EMPTY_SNAPSHOT: RadarSnapshot = {
  focusCarIdx: null,
  playerPct: 0,
  playerSpeed: 0,
  trackLength: 0,
  focusOnPitRoad: false,
  focusInPitBox: false,
  isOnTrack: false,
  formation: null,
  follow: null,
  focusBrake: null,
  caution: false,
  poleSideNotice: null,
  roadLane: 0,
  mapFrame: null,
  roadEdges: null,
  cars: [],
  hazards: [],
  version: 0,
};

const selectSnapshot = (snapshot: RadarSnapshot) => snapshot;
const sameVersion = (a: RadarSnapshot, b: RadarSnapshot) =>
  a.version === b.version;

const appearanceFor = (
  fill: string,
  label: string,
  size: CarSize
): RadarCarAppearance => ({
  fill,
  textColor: textColorFor(fill),
  label,
  length: size.length,
  width: size.width,
});

const useLiveRadarScene = (
  settings: RadarConfig,
  sessionVisible: boolean
): RadarScene => {
  const snapshot =
    useRadarSelector(selectSnapshot, { equality: sameVersion }) ??
    EMPTY_SNAPSHOT;
  const drivers = useSessionDrivers();
  const hiddenDrivers = useSessionLeagueHiddenDrivers();
  const trackId = useSessionStore(
    (state) => state.session?.WeekendInfo?.TrackID
  );
  const trackLength = useTrackLength();
  const trackType = useSessionStore(
    (state) => state.session?.WeekendInfo?.TrackType
  );
  // iRacing's DisplayUnits: 0 is imperial. Unknown (no sim) reads metric.
  const displayUnits = useSessionBarSelector(sessionBarSelectors.displayUnits);
  const metric = displayUnits !== 0;

  const trackDrawing = useSessionTrackDrawing(
    sessionVisible ? trackId : undefined
  );
  const geometry = useMemo(() => {
    const path = getTrackPathData(trackId, trackDrawing);
    return path && trackLength > 0
      ? buildTrackGeometry(path, trackLength)
      : null;
  }, [trackId, trackLength, trackDrawing]);

  const customFill = radarCustomFill(settings);
  const colorMode = settings.rivalColorMode;
  const sizeOptions = useMemo(
    () => ({
      sizeByClass: settings.sizeByClass,
      classSizes: settings.classSizes,
      fallback: { length: settings.carLength, width: settings.carWidth },
    }),
    [
      settings.sizeByClass,
      settings.classSizes,
      settings.carLength,
      settings.carWidth,
    ]
  );
  const appearance = useMemo(() => {
    const map = new Map<number, RadarCarAppearance>();
    for (const driver of [...(drivers ?? []), ...(hiddenDrivers ?? [])]) {
      const fill = rivalFill(colorMode, customFill, {
        license: driver.LicString,
        rating: driver.IRating,
        classColor: colorNumToHex(driver.CarClassColor),
      });
      // The sim's class: a league class name says nothing about the car's
      // body, and the saved sizes are keyed by the sim's class names.
      const size = resolveCarSize(
        driver.SimCarClassShortName ?? driver.CarClassShortName,
        driver.CarScreenName,
        sizeOptions
      );
      map.set(driver.CarIdx, appearanceFor(fill, driver.CarNumber ?? '', size));
    }
    return map;
  }, [drivers, hiddenDrivers, customFill, colorMode, sizeOptions]);

  // Our own size: the focus car's class, so overlap is judged on both cars.
  const focusSize =
    (snapshot.focusCarIdx !== null
      ? appearance.get(snapshot.focusCarIdx)
      : undefined) ?? sizeOptions.fallback;

  const cars = useMemo(
    () =>
      selectRadarCars(snapshot, {
        range: settings.range,
        carLength: settings.carLength,
        hideInPit: settings.hideInPit,
      }),
    [snapshot, settings.range, settings.carLength, settings.hideInPit]
  );

  const frame: RadarFrame = useMemo(
    () => ({
      playerPct: snapshot.playerPct,
      playerSpeed: snapshot.playerSpeed,
      trackLength: snapshot.trackLength,
      cars,
      follow: snapshot.follow,
      focusBrake: snapshot.focusBrake,
      quiet:
        snapshot.caution ||
        snapshot.formation !== null ||
        snapshot.focusOnPitRoad,
      // From pit road the cars on track are none of our business.
      hazards: snapshot.focusOnPitRoad ? [] : snapshot.hazards,
      poleSideNotice: snapshot.poleSideNotice,
      roadLane: snapshot.roadLane,
      mapFrame: snapshot.mapFrame ?? null,
      roadEdges: snapshot.roadEdges ?? null,
    }),
    [snapshot, cars]
  );

  return {
    snapshot,
    frame,
    appearance,
    geometry,
    focusSize,
    metric,
    trackType,
  };
};

export const useRadarScene = demoable(useLiveRadarScene);
