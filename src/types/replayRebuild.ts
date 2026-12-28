import type { PitStopsSnapshot } from './channels/pitStops';
export type ReplayRebuildStatus =
  | { kind: 'idle'; disconnected?: boolean }
  | { kind: 'preparing' }
  | {
      kind: 'sweeping';
      sessionNum: number;
      sessionIndex: number;
      totalSessions: number;
      canFinishScan: boolean;
      lapsFound: number;
    }
  | {
      kind: 'writing';
    }
  | {
      kind: 'done';
      incidentsTotal: number;
      lapsTotal: number;
      completedAt: number;
    }
  | {
      kind: 'interrupted';
      retry?: 'finish';
      sessionIndex: number;
      totalSessions: number;
    };

export interface ReplayRebuildSnapshot {
  status: ReplayRebuildStatus;
  version: number;
}

export interface ReplayRebuildBridge {
  selectCapture: (version: number, rebuilt: boolean) => Promise<void>;
  getStops: (
    version: number,
    sessionNum: number
  ) => Promise<PitStopsSnapshot | null>;
  start: (sessionNums: number[]) => Promise<void>;
  resume: () => Promise<void>;
  cancel: () => Promise<void>;
  finishScan: () => Promise<void>;
}
