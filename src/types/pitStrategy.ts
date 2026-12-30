export interface PitStrategyConfig {
  mode: 'class' | 'relative';
  compulsoryStops: number;
  laneLoss: number;
  pageSeconds: number;
  className: string;
}
export interface StrategyRow {
  idx: number;
  name: string;
  position: number;
  completed: number;
  stops: number[];
  next: number | null;
  cpsOnly: boolean;
  effective: number | null;
}
export interface StrategySnapshot {
  version: number;
  rows: StrategyRow[];
  total: number;
  player: number;
  historyKnown: boolean;
  seeking: boolean;
  time: number;
  required: number;
  className: string;
}
