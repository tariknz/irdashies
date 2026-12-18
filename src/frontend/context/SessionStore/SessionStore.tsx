import type {
  CameraGroup,
  Driver,
  Session,
  SessionQualifyPosition,
  SessionResults,
} from '@irdashies/types';
import { create, useStore } from 'zustand';
import { useStoreWithEqualityFn } from 'zustand/traditional';
import { arrayShallowCompare } from './arrayShallowCompare';
import {
  setLeagueClassColors,
  setLeagueSingleClassColor,
} from '@irdashies/utils/colors';
import { LEAGUE_CLASS_ID_BASE } from '@irdashies/types';
import { shallow } from 'zustand/shallow';

interface SessionState {
  session: Session | null;
  setSession: (session: Session) => void;
  resetSession: () => void;
}

export const useSessionStore = create<SessionState>((set) => ({
  session: null as Session | null,
  setSession: (session: Session) => set({ session }),
  resetSession: () => set({ session: null }),
}));

let leagueColorDrivers: readonly Driver[] | undefined;

useSessionStore.subscribe((state) => {
  const info = state.session?.DriverInfo;
  setLeagueSingleClassColor(info?.LeagueSingleClassColor);
  if (info?.Drivers === leagueColorDrivers) return;
  leagueColorDrivers = info?.Drivers;
  const colors = new Set<number>();
  for (const driver of leagueColorDrivers ?? []) {
    if (driver.CarClassID >= LEAGUE_CLASS_ID_BASE)
      colors.add(driver.CarClassColor & 0xffffff);
  }
  setLeagueClassColors(colors);
});

export const useSessionDrivers = () =>
  useStoreWithEqualityFn(
    useSessionStore,
    (state) => state.session?.DriverInfo?.Drivers,
    arrayShallowCompare
  );

export const useSessionLeagueHiddenDrivers = () =>
  useStoreWithEqualityFn(
    useSessionStore,
    (state) => state.session?.DriverInfo?.LeagueHiddenDrivers,
    arrayShallowCompare
  );

export const useSingleSession = (sessionNum: number | undefined) =>
  useStoreWithEqualityFn(
    useSessionStore,
    (state) =>
      state.session?.SessionInfo?.Sessions?.find(
        (state) => state.SessionNum === sessionNum
      ),
    shallow
  );

/**
 * Number, name and type of every session in the event. Only changes when the
 * session list itself changes, not on every session-info update.
 */
export const useSessionList = () =>
  useStoreWithEqualityFn(
    useSessionStore,
    (state) =>
      state.session?.SessionInfo?.Sessions?.map(
        ({ SessionNum, SessionName, SessionType }) => ({
          SessionNum,
          SessionName,
          SessionType,
        })
      ),
    arrayShallowCompare
  );

export const useSessionType = (sessionNum: number | undefined) =>
  useStore(
    useSessionStore,
    (state) =>
      state.session?.SessionInfo?.Sessions?.find(
        (state) => state.SessionNum === sessionNum
      )?.SessionType
  );

export const useSessionName = (sessionNum: number | undefined) =>
  useStore(
    useSessionStore,
    (state) =>
      state.session?.SessionInfo?.Sessions?.find(
        (state) => state.SessionNum === sessionNum
      )?.SessionName
  );

export const useSessionLaps = (sessionNum: number | undefined) =>
  useStore(
    useSessionStore,
    (state) =>
      state.session?.SessionInfo?.Sessions?.find(
        (state) => state.SessionNum === sessionNum
      )?.SessionLaps
  );

export const useSessionIsOfficial = () =>
  useStore(useSessionStore, (state) => !!state.session?.WeekendInfo?.Official);

export const useWeekendInfoSeriesID = () =>
  useStore(useSessionStore, (state) => state.session?.WeekendInfo?.SeriesID);

export const useWeekendInfoEventType = () =>
  useStore(useSessionStore, (state) => state.session?.WeekendInfo?.EventType);

export const useWeekendInfoNumCarClasses = () =>
  useStore(
    useSessionStore,
    (state) => state.session?.WeekendInfo?.NumCarClasses
  );

export const useWeekendInfoTeamRacing = () =>
  useStore(useSessionStore, (state) => state.session?.WeekendInfo?.TeamRacing);

export const useTrackDisplayName = () =>
  useStore(
    useSessionStore,
    (state) => state.session?.WeekendInfo?.TrackDisplayName
  );

export const useDriverCarIdx = () =>
  useStore(useSessionStore, (state) => state.session?.DriverInfo?.DriverCarIdx);

/** iRacing customer id of the user running this client. */
export const useDriverUserId = () =>
  useStore(useSessionStore, (state) => state.session?.DriverInfo?.DriverUserID);

export const useSessionPositions = (sessionNum: number | undefined) =>
  useStoreWithEqualityFn(
    useSessionStore,
    (state): SessionResults[] | undefined =>
      state.session?.SessionInfo?.Sessions?.find(
        (s) => s.SessionNum === sessionNum
      )?.ResultsPositions ?? undefined,
    arrayShallowCompare
  );

export const useSessionFastestLaps = (sessionNum: number | undefined) =>
  useStoreWithEqualityFn(
    useSessionStore,
    (state) =>
      state.session?.SessionInfo?.Sessions?.find(
        (state) => state.SessionNum === sessionNum
      )?.ResultsFastestLap,
    arrayShallowCompare
  );

export const useSessionQualifyingResults = () =>
  useStoreWithEqualityFn(
    useSessionStore,
    (state): SessionResults[] | undefined =>
      state.session?.QualifyResultsInfo?.Results ?? undefined,
    arrayShallowCompare
  );

export const useSessionQualifyPositions = (sessionNum: number | undefined) =>
  useStoreWithEqualityFn(
    useSessionStore,
    (state): SessionQualifyPosition[] | undefined =>
      state.session?.SessionInfo?.Sessions?.find(
        (s) => s.SessionNum === sessionNum
      )?.QualifyPositions,
    arrayShallowCompare
  );

/**
 * Camera groups this track and car offer, e.g. "Far Chase", "TV1". Group
 * numbers are session-specific, so anything that stores a camera choice must
 * store the name and resolve the number against this list.
 */
export const useSessionCameraGroups = () =>
  useStoreWithEqualityFn(
    useSessionStore,
    (state): CameraGroup[] | undefined => state.session?.CameraInfo?.Groups,
    arrayShallowCompare
  );

/**
 * @returns The track length in meters
 */
export const useTrackLength = () =>
  useStore(useSessionStore, (state) => {
    const length = state.session?.WeekendInfo?.TrackLength;
    const [value, unit] = length?.split(' ') ?? [];
    if (unit === 'km') {
      return parseFloat(value) * 1000;
    }
    return parseFloat(value);
  });

/**
 * @returns The car index and car class estimated lap time for each driver
 */
let cachedEstLapTime: Record<number, number> | undefined;
let cachedEstLapTimeDrivers: unknown;
export const useCarIdxClassEstLapTime = () =>
  useStoreWithEqualityFn(
    useSessionStore,
    (state) => {
      const drivers = state.session?.DriverInfo?.Drivers;
      if (drivers === cachedEstLapTimeDrivers) return cachedEstLapTime;
      cachedEstLapTimeDrivers = drivers;
      cachedEstLapTime = drivers?.reduce(
        (acc, driver) => {
          acc[driver.CarIdx] = driver.CarClassEstLapTime;
          return acc;
        },
        {} as Record<number, number>
      );
      return cachedEstLapTime;
    },
    shallow
  );

export const useCarSetup = () =>
  useStore(useSessionStore, (state) => state.session?.CarSetup);

export const useDriverTires = () =>
  useStoreWithEqualityFn(
    useSessionStore,
    (state) => state.session?.DriverInfo?.DriverTires,
    arrayShallowCompare
  );
