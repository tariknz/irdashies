import type { SessionBarConfig } from './widgetConfigs';

export const DEFAULT_SESSION_BAR_DISPLAY_ORDER = [
  'sessionName',
  'strengthOfField',
  'sessionTime',
  'sessionLaps',
  'incidentCount',
  'brakeBias',
  'localTime',
  'sessionClockTime',
  'trackWetness',
  'trackState',
  'precipitation',
  'humidity',
  'airTemperature',
  'trackTemperature',
  'wind',
  'trackName',
  'fuelLevel',
  'lastLap',
  'bestLap',
  'topSpeed',
  'manufacturerPosition',
  'classRank',
  'trackLimits',
] as const;

export type SessionBarItemKey =
  (typeof DEFAULT_SESSION_BAR_DISPLAY_ORDER)[number];

const SESSION_BAR_ITEM_KEY_SET = new Set<string>(
  DEFAULT_SESSION_BAR_DISPLAY_ORDER
);

export const isSessionBarItemKey = (
  value: unknown
): value is SessionBarItemKey =>
  typeof value === 'string' && SESSION_BAR_ITEM_KEY_SET.has(value);

export function defaultSessionBar(
  position: 'header' | 'footer'
): SessionBarConfig {
  const header = position === 'header';
  return {
    enabled: true,
    sessionName: { enabled: header },
    ...(header && { strengthOfField: { enabled: false } }),
    sessionTime: { enabled: header, mode: 'Remaining' },
    sessionLaps: { enabled: true },
    incidentCount: { enabled: header },
    brakeBias: { enabled: false },
    localTime: { enabled: !header },
    sessionClockTime: { enabled: false },
    trackWetness: { enabled: !header },
    trackState: { enabled: false },
    precipitation: { enabled: false },
    humidity: { enabled: false },
    airTemperature: { enabled: !header, unit: 'Metric' },
    trackTemperature: { enabled: !header, unit: 'Metric' },
    wind: { enabled: false },
    trackName: { enabled: false },
    fuelLevel: { enabled: false },
    lastLap: { enabled: false },
    bestLap: { enabled: false },
    topSpeed: { enabled: false },
    manufacturerPosition: { enabled: false },
    classRank: { enabled: false },
    displayOrder: [...DEFAULT_SESSION_BAR_DISPLAY_ORDER],
  };
}
