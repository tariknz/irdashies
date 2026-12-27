import {
  EMPTY_SESSION_TIMING,
  type SessionTimingSnapshot,
} from '@irdashies/types';
import { shallow } from 'zustand/shallow';
import { useChannelSelector, useChannelSnapshot } from './useChannelSnapshot';

export const useSessionTimingSnapshot = (enabled = true) =>
  useChannelSnapshot('session-timing.snapshot', undefined, undefined, enabled);

const selectSessionTime = (s: SessionTimingSnapshot) => ({
  sessionType: s.sessionType,
  time: s.time,
  timeRemaining: s.timeRemaining,
  timeTotal: s.timeTotal,
  state: s.state,
  greenFlagTimestamp: s.greenFlagTimestamp,
  isFixedLapRace: s.isFixedLapRace,
  totalRaceTime: s.totalRaceTime,
  adjustedRaceTime: s.adjustedRaceTime,
});
const EMPTY_TIME = selectSessionTime(EMPTY_SESSION_TIMING);

export const useSessionTimeTiming = () =>
  useChannelSelector('session-timing.snapshot', selectSessionTime, {
    equality: shallow,
  }) ?? EMPTY_TIME;

const selectSessionLaps = (s: SessionTimingSnapshot) => ({
  sessionType: s.sessionType,
  currentLap: s.currentLap,
  totalLaps: s.totalLaps,
  state: s.state,
  totalRaceLaps: s.totalRaceLaps,
  isFixedLapRace: s.isFixedLapRace,
});
const EMPTY_LAPS = selectSessionLaps(EMPTY_SESSION_TIMING);

export const useSessionLapsTiming = () =>
  useChannelSelector('session-timing.snapshot', selectSessionLaps, {
    equality: shallow,
  }) ?? EMPTY_LAPS;
