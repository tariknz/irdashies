import { useEffect, useRef, useState } from 'react';
import { demoable } from '@irdashies/frontend/widgetDemo/demoable';
import {
  describeWeatherChange,
  type WeatherHeadline,
  type WeatherSample,
} from '../weatherChange';

export interface WeatherPopup {
  headline: WeatherHeadline;
  id: number;
}

/**
 * Pops the card up on start, whenever conditions change enough to matter,
 * and every `intervalMinutes` (0 = only on change). It hides itself after
 * `showSeconds`.
 */
const useLiveWeatherPopup = (
  sample: WeatherSample | undefined,
  intervalMinutes: number,
  showSeconds: number,
  sessionId: number | undefined
): WeatherPopup | null => {
  const [popup, setPopup] = useState<WeatherPopup | null>(null);
  // Conditions as viewers last saw them; slow drifts add up against this.
  const seen = useRef<WeatherSample | undefined>(undefined);
  const latest = useRef(sample);

  useEffect(() => {
    seen.current = undefined;
  }, [sessionId]);

  useEffect(() => {
    latest.current = sample;
    if (!sample) return;
    const headline = seen.current
      ? describeWeatherChange(seen.current, sample)
      : 'conditions';
    if (!headline) return;
    seen.current = sample;
    setPopup((p) => ({ headline, id: (p?.id ?? 0) + 1 }));
  }, [sample]);

  useEffect(() => {
    if (!intervalMinutes) return;
    const id = setInterval(() => {
      if (!latest.current) return;
      seen.current = latest.current;
      setPopup((p) => ({ headline: 'update', id: (p?.id ?? 0) + 1 }));
    }, intervalMinutes * 60_000);
    return () => clearInterval(id);
  }, [intervalMinutes]);

  useEffect(() => {
    if (!popup) return;
    const id = setTimeout(() => setPopup(null), showSeconds * 1000);
    return () => clearTimeout(id);
  }, [popup, showSeconds]);

  return popup;
};

export const useWeatherPopup = demoable(useLiveWeatherPopup);
