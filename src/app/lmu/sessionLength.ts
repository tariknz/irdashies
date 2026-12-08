const LMU_PHASE_GREEN = 5;
const UNLIMITED_SESSION_SECONDS = 604800;

export interface LmuSessionLengthState {
  sessionKey: number | null;
  length: number | null;
}

export const createLmuSessionLengthState = (): LmuSessionLengthState => ({
  sessionKey: null,
  length: null,
});

interface LmuSessionLengthSource {
  gamePhase: number;
  endET: number;
  sessionTimeRemaining: number;
}

const isSessionLength = (seconds: number): boolean =>
  Number.isFinite(seconds) &&
  seconds > 0 &&
  seconds < UNLIMITED_SESSION_SECONDS;

export const lmuSessionTimeTotal = (
  raw: LmuSessionLengthSource,
  sessionKey: number,
  state?: LmuSessionLengthState
): number => {
  const beforeGreen =
    raw.gamePhase < LMU_PHASE_GREEN &&
    isSessionLength(raw.sessionTimeRemaining);
  if (!state) return beforeGreen ? raw.sessionTimeRemaining : raw.endET;
  if (state.sessionKey !== sessionKey) {
    state.sessionKey = sessionKey;
    state.length = null;
  }
  if (beforeGreen) state.length = raw.sessionTimeRemaining;
  return state.length ?? raw.endET;
};
