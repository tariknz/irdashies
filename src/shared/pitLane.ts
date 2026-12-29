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
  community: number | null | undefined,
  lovely: number | null | undefined
): [number | null, PitMarkerSource | null] {
  if (saved != null && source) return [saved, source];
  if (observed != null) return [observed, 'observed'];
  if (community != null) return [community, 'community'];
  if (lovely != null && lovely >= 0 && lovely <= 1) return [lovely, 'lovely'];
  return saved == null ? [null, null] : [saved, 'legacy'];
}

/** Entry and exit can be calibrated independently. Only use untagged saves as a last resort. */
export function resolvePitLane(
  lovely?: PitLaneTrackData | null,
  saved?: SavedPitLaneData | null,
  observed?: PitLaneTrackData,
  community?: PitLaneTrackData
): PitLaneMarkers {
  const [pitEntryPct, pitEntrySource] = marker(
    saved?.pitEntryPct,
    saved?.pitEntrySource,
    observed?.pitEntryPct,
    community?.pitEntryPct,
    lovely?.pitEntryPct
  );
  const [pitExitPct, pitExitSource] = marker(
    saved?.pitExitPct,
    saved?.pitExitSource,
    observed?.pitExitPct,
    community?.pitExitPct,
    lovely?.pitExitPct
  );
  return { pitEntryPct, pitExitPct, pitEntrySource, pitExitSource };
}

export function resolveRoadBoundary(
  saved: number | null | undefined,
  source: SavedPitLaneData['pitRoadEntrySource'],
  community: number | null | undefined
) {
  return saved != null && source ? saved : (community ?? saved);
}
