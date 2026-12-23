import type {
  PitLaneMarkers,
  PitLaneTrackData,
  PitMarkerSource,
  SavedPitLaneData,
} from '../types/pitLane';

function marker(
  saved: number | null | undefined,
  source: SavedPitLaneData['pitEntrySource'],
  observed: number | null | undefined,
  lovely: number | null | undefined
): [number | null, PitMarkerSource | null] {
  if (saved != null && source) return [saved, source];
  if (observed != null) return [observed, 'observed'];
  if (lovely != null && lovely >= 0 && lovely <= 1) return [lovely, 'lovely'];
  return saved == null ? [null, null] : [saved, 'legacy'];
}

/** Entry and exit can be calibrated independently. Only use untagged saves as a last resort. */
export function resolvePitLane(
  lovely?: PitLaneTrackData | null,
  saved?: SavedPitLaneData | null,
  observed?: PitLaneTrackData
): PitLaneMarkers {
  const [pitEntryPct, pitEntrySource] = marker(
    saved?.pitEntryPct,
    saved?.pitEntrySource,
    observed?.pitEntryPct,
    lovely?.pitEntryPct
  );
  const [pitExitPct, pitExitSource] = marker(
    saved?.pitExitPct,
    saved?.pitExitSource,
    observed?.pitExitPct,
    lovely?.pitExitPct
  );
  return { pitEntryPct, pitExitPct, pitEntrySource, pitExitSource };
}
