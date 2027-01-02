export interface PitLaneTrackData {
  /** Outer road boundaries, independent of the speed-limit cones below. */
  pitRoadEntryPct?: number | null;
  pitRoadExitPct?: number | null;
  pitEntryPct: number | null;
  pitExitPct: number | null;
}

/** Untagged positions predate confirmation and are fallbacks only. */
export interface SavedPitLaneData extends PitLaneTrackData {
  pitRoadEntrySource?: 'confirmed' | 'manual';
  pitRoadExitSource?: 'confirmed' | 'manual';
  pitEntrySource?: 'confirmed' | 'manual';
  pitExitSource?: 'confirmed' | 'manual';
}

export type PitMarkerSource =
  | 'manual'
  | 'confirmed'
  | 'observed'
  | 'community'
  | 'lovely'
  | 'legacy'
  | 'geometry';

/** The exact layout fractions used for a forecast, independent of later learning. */
export interface PitLaneMarkers extends PitLaneTrackData {
  pitEntrySource: PitMarkerSource | null;
  pitExitSource: PitMarkerSource | null;
}

export interface PitLaneBridge {
  getPitLaneData: (trackId: string) => Promise<PitLaneCalibration>;
  updatePitLaneData: (
    trackId: string,
    data: Partial<PitLaneTrackData>,
    revision: number,
    sourceId: string
  ) => Promise<boolean>;
  getCurrentTrackPitLaneInfo: () => Promise<CurrentTrackPitLaneInfo | null>;
  resetPitLaneData: (trackId: string) => Promise<void>;
  /** Desktop only: open the fixed calibration file in its default application. */
  openPitLaneDataFile?: () => Promise<void>;
  /** Desktop only: apply externally saved calibration edits to all overlays. */
  reloadPitLaneDataFile?: () => Promise<void>;
}

export interface PitLaneCalibration {
  trackId: string;
  /** Main-instance identity; a reconnect may start a new revision sequence. */
  sourceId: string;
  /** Reset generation. Saves from an older generation cannot restore old data. */
  revision: number;
  data: SavedPitLaneData | null;
  /** Read-only fallback. Never include these positions in local submissions. */
  community?: PitLaneTrackData;
}

export interface CurrentTrackPitLaneInfo {
  trackId: string;
  trackName: string;
  hasCalibration: boolean;
  /** Native editing workflow pauses automatic saves until a valid reload. */
  learningPaused?: boolean;
}
