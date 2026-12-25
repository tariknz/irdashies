import type { Translate } from '@irdashies/i18n';

/** A property the settings page offers with one click. */
export interface QuickProperty {
  path: string;
  /** The label written to the dashboard, English in every language. */
  saved: string;
  /** Key of the name shown, in `widgets/telemetryinspector.json`. */
  labelKey: string;
}

export const TELEMETRY_PROPERTIES: readonly QuickProperty[] = [
  { path: 'Speed', saved: 'Speed', labelKey: 'common:settingsPage.speed' },
  { path: 'RPM', saved: 'RPM', labelKey: 'settings.property.rpm' },
  { path: 'Gear', saved: 'Gear', labelKey: 'common:settingsPage.gear' },
  {
    path: 'Throttle',
    saved: 'Throttle',
    labelKey: 'common:settingsPage.throttle',
  },
  { path: 'Brake', saved: 'Brake', labelKey: 'common:settingsPage.brake' },
  { path: 'Clutch', saved: 'Clutch', labelKey: 'settings.property.clutch' },
  {
    path: 'SteeringWheelAngle',
    saved: 'Steering Angle',
    labelKey: 'settings.property.steeringAngle',
  },
  { path: 'Lap', saved: 'Lap', labelKey: 'settings.property.lap' },
  {
    path: 'LapDist',
    saved: 'Lap Distance',
    labelKey: 'settings.property.lapDistance',
  },
  {
    path: 'LapDistPct',
    saved: 'Lap Distance %',
    labelKey: 'settings.property.lapDistancePercent',
  },
  {
    path: 'SessionTime',
    saved: 'Session Time',
    labelKey: 'settings.property.sessionTime',
  },
  {
    path: 'SessionTimeRemain',
    saved: 'Time Remaining',
    labelKey: 'settings.property.timeRemaining',
  },
  {
    path: 'FuelLevel',
    saved: 'Fuel Level',
    labelKey: 'settings.property.fuelLevel',
  },
  {
    path: 'FuelLevelPct',
    saved: 'Fuel Level %',
    labelKey: 'settings.property.fuelLevelPercent',
  },
  {
    path: 'FuelUsePerHour',
    saved: 'Fuel Use/Hour',
    labelKey: 'settings.property.fuelUsePerHour',
  },
  {
    path: 'IsOnTrack',
    saved: 'Is On Track',
    labelKey: 'settings.property.isOnTrack',
  },
  {
    path: 'CarIdxLapDistPct',
    saved: 'Car Lap Dist %',
    labelKey: 'settings.property.carLapDistancePercent',
  },
  {
    path: 'CarIdxOnPitRoad',
    saved: 'Car On Pit Road',
    labelKey: 'settings.property.carOnPitRoad',
  },
  {
    path: 'CarIdxPosition',
    saved: 'Car Position',
    labelKey: 'settings.property.carPosition',
  },
  {
    path: 'PlayerCarPosition',
    saved: 'Player Position',
    labelKey: 'settings.property.playerPosition',
  },
  {
    path: 'PlayerCarClassPosition',
    saved: 'Player Class Position',
    labelKey: 'settings.property.playerClassPosition',
  },
  {
    path: 'AirTemp',
    saved: 'Air Temperature',
    labelKey: 'common:settingsPage.airTemperature',
  },
  {
    path: 'TrackTemp',
    saved: 'Track Temperature',
    labelKey: 'common:settingsPage.trackTemperature',
  },
  {
    path: 'TrackTempCrew',
    saved: 'Track Temp (Crew)',
    labelKey: 'settings.property.trackTemperatureCrew',
  },
  // LMU only. Absent under iRacing, where they read N/A.
  {
    path: 'LmuPitStopTime',
    saved: 'LMU Pit Stop Time',
    labelKey: 'settings.property.lmuPitStopTime',
  },
  {
    path: 'LmuRepairTime',
    saved: 'LMU Repair Time',
    labelKey: 'settings.property.lmuRepairTime',
  },
  {
    path: 'LmuRefuelTarget',
    saved: 'LMU Refuel Target',
    labelKey: 'settings.property.lmuRefuelTarget',
  },
  {
    path: 'LmuRefuelTargetIsVirtualEnergy',
    saved: 'LMU Refuel Is Virtual Energy',
    labelKey: 'settings.property.lmuRefuelIsVirtualEnergy',
  },
  {
    path: 'LmuVirtualEnergy',
    saved: 'LMU Virtual Energy',
    labelKey: 'common:settingsPage.virtualEnergy',
  },
  {
    path: 'LmuStateOfCharge',
    saved: 'LMU State Of Charge',
    labelKey: 'settings.property.lmuStateOfCharge',
  },
  {
    path: 'LmuRegen',
    saved: 'LMU Regen',
    labelKey: 'settings.property.lmuRegen',
  },
  {
    path: 'LmuBrakeWear',
    saved: 'LMU Brake Wear',
    labelKey: 'settings.property.lmuBrakeWear',
  },
  {
    path: 'LmuSuspensionDamage',
    saved: 'LMU Suspension Damage',
    labelKey: 'settings.property.lmuSuspensionDamage',
  },
  {
    path: 'LmuAeroDamage',
    saved: 'LMU Aero Damage',
    labelKey: 'settings.property.lmuAeroDamage',
  },
  {
    path: 'LmuDentSeverity',
    saved: 'LMU Dent Severity',
    labelKey: 'settings.property.lmuDentSeverity',
  },
  {
    path: 'LmuWheelDetached',
    saved: 'LMU Wheel Detached',
    labelKey: 'settings.property.lmuWheelDetached',
  },
  {
    path: 'LmuBodyDetached',
    saved: 'LMU Body Detached',
    labelKey: 'settings.property.lmuBodyDetached',
  },
  {
    path: 'LmuLastImpactET',
    saved: 'LMU Last Impact ET',
    labelKey: 'settings.property.lmuLastImpactTime',
  },
  {
    path: 'LmuLastImpactPos',
    saved: 'LMU Last Impact Pos',
    labelKey: 'settings.property.lmuLastImpactPosition',
  },
];

export const SESSION_PROPERTIES: readonly QuickProperty[] = [
  {
    path: 'WeekendInfo.TrackName',
    saved: 'Track Name',
    labelKey: 'settings.property.trackName',
  },
  {
    path: 'WeekendInfo.TrackLength',
    saved: 'Track Length',
    labelKey: 'settings.property.trackLength',
  },
  {
    path: 'WeekendInfo.TeamRacing',
    saved: 'Team Racing',
    labelKey: 'settings.property.teamRacing',
  },
  {
    path: 'WeekendInfo.NumCarClasses',
    saved: 'Num Car Classes',
    labelKey: 'settings.property.carClassCount',
  },
  {
    path: 'WeekendInfo.EventType',
    saved: 'Event Type',
    labelKey: 'settings.property.eventType',
  },
  {
    path: 'DriverInfo.DriverCarIdx',
    saved: 'Driver Car Index',
    labelKey: 'settings.property.driverCarIndex',
  },
  {
    path: 'DriverInfo.DriverPitTrkPct',
    saved: 'Pit Track %',
    labelKey: 'settings.property.pitTrackPercent',
  },
  // LMU only, from its REST API.
  {
    path: 'DriverInfo.DriverCarFuelMaxLtr',
    saved: 'Fuel Capacity (L)',
    labelKey: 'settings.property.fuelCapacity',
  },
  {
    path: 'LmuRest.timeScale',
    saved: 'LMU Time Scale',
    labelKey: 'settings.property.lmuTimeScale',
  },
  {
    path: 'LmuRest.maxVirtualEnergy',
    saved: 'LMU Max Virtual Energy',
    labelKey: 'settings.property.lmuMaxVirtualEnergy',
  },
  {
    path: 'LmuRest.privateQualifying',
    saved: 'LMU Private Qualifying',
    labelKey: 'settings.property.lmuPrivateQualifying',
  },
  {
    path: 'LmuRest.fuelRatio',
    saved: 'LMU Fuel Ratio (L per % VE)',
    labelKey: 'settings.property.lmuFuelRatio',
  },
  {
    path: 'LmuRest.fuelLevelMax',
    saved: 'LMU Fuel Slider Max (L)',
    labelKey: 'settings.property.lmuFuelSliderMax',
  },
];

interface WatchedProperty {
  source: 'telemetry' | 'session';
  path: string;
  label?: string;
}

/**
 * The label of a watched property. One saved by a quick add button is shown in
 * the window's language; one the user typed stays as it is.
 */
export const watchedLabel = (
  { source, path, label }: WatchedProperty,
  t: Translate
): string | undefined => {
  const quick = (
    source === 'telemetry' ? TELEMETRY_PROPERTIES : SESSION_PROPERTIES
  ).find((property) => property.path === path);
  return quick && quick.saved === label ? t(quick.labelKey) : label;
};
