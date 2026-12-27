import { isLmuRaceSession } from './mapSession';

const LMU_PHASE_GREEN = 5;
const UNLIMITED_SESSION_SECONDS = 604800;
const CLOCK_TOLERANCE_SECONDS = 2;

export interface LmuSessionLengthState {
  trackName: string | null;
  session: number | null;
  serverName: string | null;
  sessionId: number | null;
  clock: number | null;
  length: number | null;
}

export const createLmuSessionLengthState = (): LmuSessionLengthState => ({
  trackName: null,
  session: null,
  serverName: null,
  sessionId: null,
  clock: null,
  length: null,
});

export const resetLmuSessionLengthState = (
  state: LmuSessionLengthState
): void => {
  state.trackName = null;
  state.session = null;
  state.serverName = null;
  state.sessionId = null;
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
}

const isSessionLength = (seconds: number): boolean =>
  Number.isFinite(seconds) &&
  seconds > 0 &&
  seconds < UNLIMITED_SESSION_SECONDS;

const isSameSession = (
  raw: LmuSessionLengthSource,
  sessionId: number | undefined,
  state: LmuSessionLengthState
): boolean =>
  state.trackName === raw.trackName &&
  state.session === raw.session &&
  state.serverName === raw.serverName &&
  (sessionId === undefined || state.sessionId === sessionId) &&
  !(
    state.clock !== null &&
    raw.currentET < state.clock - CLOCK_TOLERANCE_SECONDS
  );

export const lmuSessionTimeTotal = (
  raw: LmuSessionLengthSource,
  state?: LmuSessionLengthState,
  /** From the session identity, which sees changes this data cannot. */
  sessionId?: number
): number => {
  const beforeGreen =
    isLmuRaceSession(raw.session) &&
    raw.gamePhase < LMU_PHASE_GREEN &&
    isSessionLength(raw.sessionTimeRemaining);
  if (!state) return beforeGreen ? raw.sessionTimeRemaining : raw.endET;
  if (!isSameSession(raw, sessionId, state)) {
    state.trackName = raw.trackName;
    state.session = raw.session;
    state.serverName = raw.serverName;
    state.length = null;
  }
  state.sessionId = sessionId ?? null;
  if (Number.isFinite(raw.currentET)) state.clock = raw.currentET;
  if (beforeGreen) state.length = raw.sessionTimeRemaining;
  return state.length ?? raw.endET;
};
