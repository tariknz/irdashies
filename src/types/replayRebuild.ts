export type ReplayRebuildStatus =
  | { kind: 'idle' }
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
      retry?: 'finish' | 'cancel';
      sessionIndex: number;
      totalSessions: number;
    };

export interface ReplayRebuildSnapshot {
  status: ReplayRebuildStatus;
  version: number;
}

export interface ReplayRebuildBridge {
  start: (sessionNums: number[]) => Promise<void>;
  resume: () => Promise<void>;
  cancel: () => Promise<void>;
  finishScan: () => Promise<void>;
}
