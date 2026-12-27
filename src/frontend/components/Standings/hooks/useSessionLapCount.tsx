import { useSessionTimingSnapshot } from '@irdashies/context';
import { EMPTY_SESSION_TIMING } from '@irdashies/types';

const EMPTY = { ...EMPTY_SESSION_TIMING, isFixedLapRace: false };

export const useSessionLapCount = () => useSessionTimingSnapshot() ?? EMPTY;
