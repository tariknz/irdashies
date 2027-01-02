/**
 * Track section data utilities
 *
 * Data sourced from lovely-track-data repository:
 * https://github.com/Lovely-Sim-Racing/lovely-track-data
 *
 * This project provides per-track corner names, sectors, and pit-lane markers
 * for various racing games.
 *
 * Track data sourced from lovely-track-data repository and bundled in
 * src/frontend/assets/data/tracks-bundle.json
 * Update with: npm run fetch-lovely-track-data
 */

import { lmuTrackDataId, type PitLaneTrackData } from '@irdashies/types';
import trackDataBundle from '../assets/data/tracks-bundle.json';
import lmuTrackDataBundle from '../assets/data/lmu-tracks-bundle.json';
import { createLovelyIdLookup } from './lovelyBundleIds';
import logger from '@irdashies/utils/logger';

export interface LovelyTurn {
  name?: string;
  /**
   * The circuit's own turn number. LMU's entries carry it; iRacing's do not,
   * so an unnamed iRacing turn still falls back to a running count.
   */
  number?: number;
  // start/end are optional — Daytona's road configs have marker-only turns
  // with no start/end, and we filter those out at the mapping layer.
  start?: number;
  end?: number;
  marker?: number;
}

export interface LovelyStraight {
  name?: string;
  start?: number;
  end?: number;
  marker?: number;
}

export interface LovelySector {
  name: string;
  marker: number;
}

export interface LovelyTrack {
  name: string;
  trackId: string;
  country?: string;
  year?: number;
  length?: number;
  pitentry?: number;
  pitexit?: number;
  turn?: LovelyTurn[];
  straight?: LovelyStraight[];
  sector?: LovelySector[];
  time?: unknown[];
}

interface TrackDataBundleType {
  version: string;
  timestamp: number;
  tracks: Record<string, LovelyTrack>;
}

const findTrackId = createLovelyIdLookup(trackDataBundle.tracks);

/** iRacing layouts whose id is misspelt in the dataset. */
const MISSPELT_TRACK_IDS: Readonly<Record<string, string>> = {
  'navarra speedmedium': 'navara speedmedium',
  'oulton intbrittens': 'outlon intbrittens',
  'spielberg north': 'speilberg north',
};

/**
 * The dataset id for an iRacing TrackName, or undefined when the dataset does
 * not have that layout.
 *
 * iRacing's names ("brandshatch grandprix") are the dataset's ids, so only
 * case and punctuation may differ. Nothing is guessed from shared words: that
 * put Algarve's corners on "fuji gp", and the full lap's on "suzuka east".
 */
const trackDataId = (trackName: string): string | undefined =>
  findTrackId(trackName) ??
  findTrackId(MISSPELT_TRACK_IDS[trackName.trim().toLowerCase()] ?? '');

/**
 * Loads Lovely track data for the current iRacing track.
 *
 * Loads instantly from the bundled JSON — no network, no async.
 *
 * @param trackName WeekendInfo.TrackName from the iRacing session
 * @returns The raw Lovely track data, or null if no match in the bundle
 */
export const loadTrackData = (trackName: string): LovelyTrack | null => {
  try {
    const bundle = trackDataBundle as unknown as TrackDataBundleType;
    const id = trackDataId(trackName);
    return id ? bundle.tracks[id] : null;
  } catch (error) {
    logger.warn('Failed to load track data:', error);
    return null;
  }
};

/**
 * Loads Lovely track data for a Le Mans Ultimate track.
 *
 * A separate bundle and a separate lookup, because LMU's ids are its own
 * display names lowercased -- "fuji speedway", "bahrain endurance circuit",
 * "autódromo josé carlos pace" -- so the name the sim publishes is the key,
 * and no matching is required beyond lowering the case.
 *
 * Deliberately exact, like the iRacing lookup: guessing is what put Daytona's
 * corners on Road Atlanta. A layout the dataset has not covered yet returns
 * null, and the widgets show no corner names, which is the honest answer.
 *
 * @param trackName LMU's own track name, as mTrackName reports it
 * @returns The raw Lovely track data, or null when the dataset has no entry
 */
export const loadLmuTrackData = (trackName: string): LovelyTrack | null => {
  try {
    const bundle = lmuTrackDataBundle as unknown as TrackDataBundleType;
    return bundle.tracks[trackName.trim().toLowerCase()] ?? null;
  } catch (error) {
    logger.warn('Failed to load LMU track data:', error);
    return null;
  }
};

export function loadSessionTrackData(trackName: string): LovelyTrack | null {
  const alias = lmuTrackDataId(trackName);
  return (
    loadLmuTrackData(trackName) ??
    (alias ? loadTrackData(alias) : null) ??
    loadTrackData(trackName)
  );
}

const pitMarker = (value: number | undefined) =>
  typeof value === 'number' && value >= 0 && value <= 1 ? value : null;

/** Pit markers must match the layout, like the corners. */
export function loadLovelyPitLane(trackName: string): PitLaneTrackData | null {
  let track = loadLmuTrackData(trackName);
  if (!track) {
    const id = trackDataId(lmuTrackDataId(trackName) ?? trackName);
    if (!id) return null;
    track = (trackDataBundle as unknown as TrackDataBundleType).tracks[id];
  }
  const pitEntryPct = pitMarker(track.pitentry);
  const pitExitPct = pitMarker(track.pitexit);
  return pitEntryPct === null && pitExitPct === null
    ? null
    : { pitEntryPct, pitExitPct };
}
