export interface BrokenTrack {
  id: number;
  name: string;
  issue: string;
}

export const BROKEN_TRACKS: BrokenTrack[] = [
  { id: 175, name: 'Suzuka', issue: 'non-continuous' },
  { id: 176, name: 'Suzuka', issue: 'non-continuous' },

  { id: 207, name: 'Oran Park', issue: 'non-continuous' },
  { id: 209, name: 'Oran Park', issue: 'non-continuous' },
  { id: 211, name: 'Oran Park', issue: 'non-continuous' },

  { id: 193, name: 'Daytona Bike', issue: 'no position' },

  { id: 217, name: 'Irwindale Figure 8', issue: 'non-continuous' },
  { id: 388, name: 'Irwindale Figure 8', issue: 'non-continuous' },

  { id: 437, name: 'LA Coliseum', issue: 'two paths' },

  { id: 452, name: 'Wheatland Lucasoil', issue: 'two paths' },

  { id: 506, name: 'Slinger', issue: 'figure 8' },
];

const tracksById = new Map(BROKEN_TRACKS.map((track) => [track.id, track]));

export const isBrokenTrack = (trackId: number): boolean =>
  tracksById.has(trackId);

export const getBrokenTrackInfo = (trackId: number): BrokenTrack | undefined =>
  tracksById.get(trackId);

/**
 * Filter out broken tracks based on environment
 * In production, broken tracks are hidden
 * In development/storybook, all tracks are available
 */
export const shouldShowTrack = (
  trackId: number,
  trackDrawing:
    | { startFinish?: { point?: unknown }; active?: { inside?: unknown } }
    | null
    | undefined
): boolean => {
  if (import.meta.env?.DEV || import.meta.env?.MODE === 'storybook') {
    return true;
  }

  if (!trackDrawing?.startFinish?.point) return false;
  if (!trackDrawing?.active?.inside) return false;

  return !isBrokenTrack(trackId);
};
