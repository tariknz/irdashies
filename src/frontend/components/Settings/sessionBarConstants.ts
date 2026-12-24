import type { SessionBarItemKey } from '@irdashies/types';

// Labels for session bar items
export const SESSION_BAR_ITEM_LABELS: Record<string, string> = {
  sessionName: 'sessionBar.item.sessionName',
  sessionTime: 'sessionBar.item.sessionTime',
  sessionLaps: 'sessionBar.item.sessionLaps',
  incidentCount: 'sessionBar.item.incidentCount',
  brakeBias: 'sessionBar.item.brakeBias',
  localTime: 'sessionBar.item.localTime',
  sessionClockTime: 'sessionBar.item.sessionClockTime',
  trackWetness: 'sessionBar.item.trackWetness',
  trackState: 'sessionBar.item.trackState',
  trackLimits: 'sessionBar.item.trackLimits',
  precipitation: 'sessionBar.item.precipitation',
  humidity: 'sessionBar.item.humidity',
  airTemperature: 'sessionBar.item.airTemperature',
  trackTemperature: 'sessionBar.item.trackTemperature',
  wind: 'sessionBar.item.wind',
  trackName: 'sessionBar.item.trackName',
  fuelLevel: 'sessionBar.item.fuelLevel',
  lastLap: 'sessionBar.item.lastLap',
  bestLap: 'sessionBar.item.bestLap',
  topSpeed: 'sessionBar.item.topSpeed',
  manufacturerPosition: 'sessionBar.item.manufacturerPosition',
  classRank: 'sessionBar.item.classRank',
  strengthOfField: 'sessionBar.item.strengthOfField',
} satisfies Record<SessionBarItemKey, string>;
