export interface GridPlayback {
  mode: 'auto' | 'manual' | 'hidden';
  gridding: boolean;
  started: number;
  offset: number;
  paused: boolean;
  classKey?: string;
}
export type GridCommand =
  | { action: 'show' | 'hide' | 'auto' | 'pause' | 'resume' | 'restart' }
  | { action: 'seek'; offset: number }
  | { action: 'class'; classKey: string };
