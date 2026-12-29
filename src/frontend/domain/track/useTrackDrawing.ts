import { useEffect, useState } from 'react';
import type { TrackDrawing } from './trackDrawing';
import { loadTrackDrawing } from './trackDrawingLoader';

/**
 * The bundled drawing of a track: undefined while it is loading, null when
 * there is none. An undefined id disables loading, and has no drawing.
 */
export const useTrackDrawingWhenLoaded = (
  trackId: number | undefined
): TrackDrawing | null | undefined => {
  const [loaded, setLoaded] = useState<{
    trackId: number;
    drawing: TrackDrawing | null;
  } | null>(null);

  useEffect(() => {
    if (trackId === undefined) return;
    let cancelled = false;
    void loadTrackDrawing(trackId).then((drawing) => {
      if (!cancelled) setLoaded({ trackId, drawing });
    });
    return () => {
      cancelled = true;
    };
  }, [trackId]);

  if (trackId === undefined) return null;
  // Never show the old track while its replacement is loading.
  return loaded?.trackId === trackId ? loaded.drawing : undefined;
};

/** Undefined disables loading, e.g. when the widget is hidden or disconnected. */
export const useTrackDrawing = (
  trackId: number | undefined
): TrackDrawing | null => useTrackDrawingWhenLoaded(trackId) ?? null;
