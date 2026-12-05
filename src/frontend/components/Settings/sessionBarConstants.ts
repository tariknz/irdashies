import type { SessionBarItemKey } from '@irdashies/types';

// Labels for session bar items
export const SESSION_BAR_ITEM_LABELS: Record<string, string> = {
  sessionName: 'Session Name',
  sessionTime: 'Session Time',
  sessionLaps: 'Session Laps',
  incidentCount: 'Incident Count',
  brakeBias: 'Brake Bias',
  localTime: 'Local Time',
  sessionClockTime: 'Session Clock Time',
  trackWetness: 'Track Wetness',
  trackState: 'Track State',
  trackLimits: 'Track Limits',
  precipitation: 'Precipitation',
  humidity: 'Humidity',
  airTemperature: 'Air Temperature',
  trackTemperature: 'Track Temperature',
  wind: 'Wind',
  trackName: 'Track Name',
  fuelLevel: 'Fuel Level',
  lastLap: 'Last Lap',
  bestLap: 'Best Lap',
  topSpeed: 'Top Speed',
  manufacturerPosition: 'Manufacturer Position',
  classRank: 'Class Rank',
  strengthOfField: 'Strength of Field',
} satisfies Record<SessionBarItemKey, string>;
