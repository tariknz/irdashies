import { isLmuRaceSession } from './mapSession';

const LMU_PHASE_GREEN = 5;
const UNLIMITED_SESSION_SECONDS = 604800;
const CLOCK_TOLERANCE_SECONDS = 2;

export interface LmuSessionLengthState {
  trackName: string | null;
  session: number | null;
  serverName: string | null;
  events: number | null;
  clock: number | null;
  length: number | null;
}

export const createLmuSessionLengthState = (): LmuSessionLengthState => ({
  trackName: null,
  session: null,
  serverName: null,
  events: null,
  clock: null,
  length: null,
});

export const resetLmuSessionLengthState = (
  state: LmuSessionLengthState
): void => {
  state.trackName = null;
  state.session = null;
  state.serverName = null;
  state.events = null;
  state.clock = null;
  state.length = null;
};

interface LmuSessionLengthSource {
  trackName: string;
  session: number;
  serverName: string;
  gamePhase: number;
  currentET: number;
  endET: number;
  sessionTimeRemaining: number;
  sessionStartEvents?: number;
  sessionEndEvents?: number;
}

const isSessionLength = (seconds: number): boolean =>
  Number.isFinite(seconds) &&
  seconds > 0 &&
  seconds < UNLIMITED_SESSION_SECONDS;

const sessionEvents = (raw: LmuSessionLengthSource): number | null =>
  typeof raw.sessionStartEvents === 'number' ||
  typeof raw.sessionEndEvents === 'number'
    ? (raw.sessionStartEvents ?? 0) + (raw.sessionEndEvents ?? 0)
    : null;

const isSameSession = (
  raw: LmuSessionLengthSource,
  events: number | null,
  state: LmuSessionLengthState
): boolean =>
  state.trackName === raw.trackName &&
  state.session === raw.session &&
  state.serverName === raw.serverName &&
  !(events !== null && state.events !== null && events !== state.events) &&
  !(
    state.clock !== null &&
    raw.currentET < state.clock - CLOCK_TOLERANCE_SECONDS
  );

export const lmuSessionTimeTotal = (
  raw: LmuSessionLengthSource,
  state?: LmuSessionLengthState
): number => {
  const beforeGreen =
    isLmuRaceSession(raw.session) &&
    raw.gamePhase < LMU_PHASE_GREEN &&
    isSessionLength(raw.sessionTimeRemaining);
  if (!state) return beforeGreen ? raw.sessionTimeRemaining : raw.endET;
  const events = sessionEvents(raw);
  if (!isSameSession(raw, events, state)) {
    state.trackName = raw.trackName;
    state.session = raw.session;
    state.serverName = raw.serverName;
    state.length = null;
  }
  state.events = events;
  if (Number.isFinite(raw.currentET)) state.clock = raw.currentET;
  if (beforeGreen) state.length = raw.sessionTimeRemaining;
  return state.length ?? raw.endET;
};
