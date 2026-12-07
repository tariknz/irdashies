import { useEffect, useState } from 'react';
import type { RadarFrame } from '../../../Radar/components/RadarDisplay';
import { radarPreviewFrame } from './radarPreviewScene';

/** The scripted preview pack, moving, while `enabled`. */
export const useRadarPreviewFrame = (enabled: boolean): RadarFrame | null => {
  const [frame, setFrame] = useState<RadarFrame | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const started = performance.now();
    const timer = setInterval(
      () => setFrame(radarPreviewFrame((performance.now() - started) / 1000)),
      40
    );
    return () => {
      clearInterval(timer);
      setFrame(null);
    };
  }, [enabled]);
  return enabled ? (frame ?? radarPreviewFrame(0)) : null;
};
