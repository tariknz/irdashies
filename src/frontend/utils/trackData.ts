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

/**
 * Normalize an iRacing TrackName to find the matching bundled Lovely track.
 *
 * iRacing exposes WeekendInfo.TrackName as a space-separated lowercase slug
 * (e.g. "brandshatch grandprix", "nurburgring nordschleife") — same shape as
 * Lovely's trackId for the vast majority of tracks. Token-overlap fallback
 * handles the rare drift cases.
 */
function normalizeTrackId(trackName: string): string | null {
  const exact = findTrackId(trackName);
  if (exact) return exact;

  // Token-overlap fallback: e.g. iRacing "silverstone gp" → Lovely "silverstone 2019 gp"
  //
  // Only for a name already in the dataset's own scheme, which is lowercase
  // throughout -- every iRacing TrackName is ("roadatlanta full",
  // "nurburgring nordschleife"). A display name from another sim is Title
  // Case, and guessing at those is what produced wrong circuits: "Michelin
  // Raceway Road Atlanta" matched "daytona 2011 road" on the word "road", and
  // "WeatherTech Raceway Laguna Seca" matched "summit summit raceway" on
  // "raceway". Both widgets then showed another circuit's corners.
  //
  // Such a name has to come through LMU_TRACK_DATA_IDS or not at all. Exact
  // and punctuation-stripped matching above still applies to it, because
  // those cannot be wrong.
  if (trackName !== trackName.toLowerCase()) return null;

  const target = trackName.trim().toLowerCase();
  const targetTokens = new Set(target.split(/\s+/).filter(Boolean));
  if (targetTokens.size === 0) return null;
  // A circuit's identity is in its distinctive words, not in these.
  const GENERIC = new Set([
    'circuit',
    'international',
    'raceway',
    'road',
    'speedway',
    'park',
    'autodromo',
    'autodrome',
    'the',
    'of',
    'de',
    'la',
    'do',
    'at',
  ]);
  const distinctive = [...targetTokens].filter((t) => !GENERIC.has(t));
  if (distinctive.length === 0) return null;

  const bundle = trackDataBundle as unknown as TrackDataBundleType;
  let best: { id: string; score: number } | null = null;
  for (const id of Object.keys(bundle.tracks)) {
    const entryTokens = new Set(id.split(/\s+/).filter(Boolean));
    let overlap = 0;
    for (const t of targetTokens) if (entryTokens.has(t)) overlap += 1;
    if (overlap === 0) continue;
    // At least one distinctive word has to be shared. Agreeing only on
    // "international" or "raceway" is not a match, and that is exactly what
    // produced the wrong circuits.
    if (!distinctive.some((t) => entryTokens.has(t))) continue;
    const containsAll = overlap === targetTokens.size;
    const surplus = entryTokens.size - overlap;
    const score = (containsAll ? 1000 : 0) + overlap * 10 - surplus;
    if (!best || score > best.score) best = { id, score };
  }

  return best?.id ?? null;
}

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
    const normalizedId = normalizeTrackId(trackName);

    if (normalizedId && normalizedId in bundle.tracks) {
      return bundle.tracks[normalizedId];
    }

    return null;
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
 * Deliberately exact. The iRacing lookup has a near-miss fallback for the
 * drift between two spellings of one circuit; guessing is what put Daytona's
 * corners on Road Atlanta, and with ids this direct there is nothing to guess
 * at. A layout the dataset has not covered yet returns null, and the widgets
 * show no corner names, which is the honest answer.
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

/** Pit markers must match the layout. The corner lookup can guess a sibling layout. */
export function loadLovelyPitLane(trackName: string): PitLaneTrackData | null {
  let track = loadLmuTrackData(trackName);
  if (!track) {
    const id = findTrackId(lmuTrackDataId(trackName) ?? trackName);
    if (!id) return null;
    track = (trackDataBundle as unknown as TrackDataBundleType).tracks[id];
  }
  const pitEntryPct = pitMarker(track.pitentry);
  const pitExitPct = pitMarker(track.pitexit);
  return pitEntryPct === null && pitExitPct === null
    ? null
    : { pitEntryPct, pitExitPct };
}
