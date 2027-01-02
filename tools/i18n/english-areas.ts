import { execFileSync } from 'node:child_process';

/**
 * Which translation files hold the text of a source file. The English check
 * looks for a widget's wording only in the files listed for that widget, and
 * the coverage script looks for a file's text only in its own namespaces.
 *
 * The first matching rule wins. A file no rule matches must hold no text.
 */
type Area = readonly [pattern: RegExp, ...namespaces: string[]];

const widget = (id: string) => `widgets/${id}`;

const component = (folder: string, ...ids: string[]): Area => [
  new RegExp(`^src/frontend/components/${folder}/`),
  ...ids.map(widget),
];

const settingsPage = (name: string, ...ids: string[]): Area => [
  new RegExp(`^src/frontend/components/Settings/sections/${name}`),
  ...ids.map(widget),
];

const DRIVING_METRICS = [
  'stinthistory',
  'frictioncircle',
  'tyrepanel',
  'brakepressure',
  'suspensionposition',
  'trackclock',
  'steeringmeter',
  'cruiseodometer',
];

const AREAS: readonly Area[] = [
  // Shared types and helpers.
  // The tyre settings are part of the Standings and Relative manifests.
  [
    /^src\/types\/widgets\/properties\.ts$/,
    'common',
    widget('standings'),
    widget('relative'),
  ],
  [/^src\/types\/widgets\/types\.ts$/, 'settings'],
  [/^src\/types\/carSystems\.ts$/, widget('carsystems')],
  [/^src\/types\/gantryDock\.ts$/, widget('gantry')],
  [/^src\/types\/lmu\/(penalty|finishStatus)\.ts$/, 'common'],
  [/^src\/types\//, 'settings'],
  [/^src\/frontend\/constants\//, 'settings'],
  [/^src\/frontend\/context\/LapTraceStore\//, widget('laptrace')],
  [/^src\/frontend\/domain\/lapTrace\//, widget('laptrace')],
  [/^src\/frontend\/utils\/lapTrace\//, widget('laptrace')],
  [/^src\/frontend\/domain\/broadcast\//, widget('broadcast')],
  [
    /^src\/frontend\/domain\/(pitStops|raceControl)\//,
    widget('gantry'),
    'main',
  ],
  [/^src\/frontend\/domain\/racePlan\//, 'common'],
  [/^src\/frontend\/domain\/widgetPreview\//, 'settings'],
  [/^src\/frontend\/utils\//, 'common'],
  [/^src\/frontend\/windows\//, 'settings'],
  [/^src\/widgetPreview\.tsx$/, 'settings'],
  [/^src\/app\/streamChat\//, widget('streamchat')],
  [/^src\/app\/lmu\/mapSession\.ts$/, 'common'],
  [/^src\/app\//, 'main'],

  // Widgets.
  component('Battle', 'battle'),
  component('BlindSpotMonitor', 'blindspotmonitor'),
  component('BrakePressure', 'brakepressure'),
  component('BroadcastEvents', 'broadcastevents'),
  component('BroadcastPodium', 'broadcastpodium'),
  component('BroadcastTicker', 'broadcastticker'),
  component('BroadcastWeather', 'broadcastweather'),
  component('StartingGrid', 'startinggrid'),
  component('Broadcast', 'broadcast'),
  component('CarSystems', 'carsystems'),
  component('CornerNameOverlay', 'cornername'),
  component('CruiseOdometer', 'cruiseodometer'),
  component('Damage', 'damage'),
  component('DeltaSpeed', 'deltaspeed'),
  component('DrivingMetrics', ...DRIVING_METRICS),
  component('FasterCarsFromBehind', 'fastercarsfrombehind'),
  component('Flag', 'flag'),
  component('FlatTrackMap', 'flatmap'),
  component('FrictionCircle', 'frictioncircle'),
  component('FuelCalculator', 'fuel'),
  component('Gantry(Dock|StandingsHost)?', 'gantry'),
  component('GarageCover', 'garagecover'),
  component('HeartRate', 'heartrate'),
  component('InformationBar', 'infobar'),
  // The upload is part of the wheel picker on the General page.
  [
    /^src\/frontend\/components\/Input\/InputSteer\/wheelImageUpload\.ts$/,
    'settings',
  ],
  component('Input', 'input'),
  component('LapTimeLog', 'laptimelog'),
  component('LapTrace', 'laptrace'),
  component('PitlaneHelper', 'pitlanehelper'),
  component('PitStrategy', 'pitstrategy'),
  component('Radar', 'radar'),
  component('RejoinIndicator', 'rejoin'),
  component('Relative', 'relative'),
  component('SectorDelta', 'sectordelta'),
  component('ShiftLight', 'shiftlight'),
  component('SlowCarAhead', 'slowcarahead'),
  component('Standings', 'standings'),
  component('SteeringMeter', 'steeringmeter'),
  component('StintHistory', 'stinthistory'),
  component('StintPlan', 'stintplan'),
  component('StrategyTimeline', 'strategytimeline'),
  component('StreamChat', 'streamchat'),
  component('SuspensionPosition', 'suspensionposition'),
  component('Tachometer', 'tachometer'),
  component('TelemetryInspector', 'telemetryinspector'),
  component('TrackClock', 'trackclock'),
  component('TrackMap', 'map', 'flatmap'),
  component('TyrePanel', 'tyrepanel'),
  component('Weather', 'weather'),
  component('Wind', 'wind'),
  [/^src\/frontend\/components\/shared\//, 'common'],

  // Settings pages of the widgets.
  settingsPage('BattleSettings', 'battle'),
  settingsPage('BlindSpotMonitorSettings', 'blindspotmonitor'),
  settingsPage('BroadcastEventsSettings', 'broadcastevents'),
  settingsPage('BroadcastPodiumSettings', 'broadcastpodium'),
  settingsPage('BroadcastTickerSettings', 'broadcastticker'),
  settingsPage('BroadcastWeatherSettings', 'broadcastweather'),
  settingsPage('StartingGridSettings', 'startinggrid'),
  settingsPage('Broadcast', 'broadcast'),
  settingsPage('CarSystemsSettings', 'carsystems'),
  settingsPage('CornerNameSettings', 'cornername'),
  settingsPage('DamageSettings', 'damage'),
  settingsPage('DeltaSpeedSettings', 'deltaspeed'),
  settingsPage('DrivingMetricSettings', ...DRIVING_METRICS),
  settingsPage('FasterCarsFromBehindSettings', 'fastercarsfrombehind'),
  settingsPage('FlagSettings', 'flag'),
  settingsPage('FlatTrackMapSettings', 'flatmap'),
  settingsPage('FuelSettings', 'fuel'),
  settingsPage('Gantry', 'gantry'),
  settingsPage('gantry', 'gantry'),
  settingsPage('GarageCoverSettings', 'garagecover'),
  settingsPage('HeartRateSettings', 'heartrate'),
  settingsPage('InformationBarSettings', 'infobar'),
  settingsPage('InputSettings', 'input'),
  settingsPage('LapTimeLogSettings', 'laptimelog'),
  settingsPage('LapTrace', 'laptrace'),
  settingsPage('PitlaneHelperSettings', 'pitlanehelper'),
  settingsPage('PitStrategySettings', 'pitstrategy'),
  settingsPage('RadarSettings', 'radar'),
  settingsPage('RejoinIndicatorSettings', 'rejoin'),
  settingsPage('RelativeSettings', 'relative'),
  settingsPage('SectorDeltaSettings', 'sectordelta'),
  settingsPage('ShiftLightSettings', 'shiftlight'),
  settingsPage('SlowCarAheadSettings', 'slowcarahead'),
  settingsPage('StandingsSettings', 'standings'),
  settingsPage('StintPlanSettings', 'stintplan'),
  settingsPage('StrategyTimelineSettings', 'strategytimeline'),
  settingsPage('StreamChatSettings', 'streamchat'),
  settingsPage('TachometerSettings', 'tachometer'),
  settingsPage('TelemetryInspectorSettings', 'telemetryinspector'),
  settingsPage('TrackMapSettings', 'map'),
  settingsPage('WeatherSettings', 'weather'),
  settingsPage('WindSettings', 'wind'),
  [
    /^src\/frontend\/components\/Settings\/components\/PitLaneCalibrationSettings\.tsx$/,
    widget('pitlanehelper'),
  ],

  // The website, whose previews also use the app's own names.
  [/^site\/src\//, 'site', 'settings'],

  // The rest of the Settings interface, edit mode and window chrome.
  [/^src\/frontend\/components\//, 'settings'],
  [/^src\//, 'settings', 'main'],
];

const MANIFEST = /^src\/types\/widgets\/(?!index|types|properties)\w+\.ts$/;

/** Tests, stories, sample data and generated files are not shown to users. */
const NOT_APP_TEXT = [
  /\.(spec|test|stories)\.tsx?$/,
  /(^|\/)(mock-data|navigationResearch|fixtures|widgetDemo)\//,
  /(^|\/)(widgetDemo|mock[A-Z]\w*|\w*[Ff]ixture|demoData|demoField|\w*Demo|pitStopsSample|previewEvents)\.tsx?$/,
  /^src\/(app\/demo|testing|locales)\//,
  /^site\/src\/shims\//,
  // The page does not use these two.
  /^site\/src\/sections\/(CoachMarks|HowItWorks)\.tsx$/,
];

/** Named like sample data, but it draws texts of the website. */
const SITE_DEMO = 'site/src/sections/LapTraceDemo.tsx';

export const isAppSource = (file: string): boolean =>
  /^(site\/)?src\/.*\.tsx?$/.test(file) &&
  !file.endsWith('.d.ts') &&
  // Manifest text is generated and has its own test.
  !MANIFEST.test(file) &&
  (file === SITE_DEMO || !NOT_APP_TEXT.some((pattern) => pattern.test(file)));

/** Tracked and new source files that can hold text shown to users. */
export const listAppSource = (root: string): string[] =>
  execFileSync(
    'git',
    [
      'ls-files',
      '--cached',
      '--others',
      '--exclude-standard',
      'src',
      'site/src',
    ],
    { cwd: root, encoding: 'utf8' }
  )
    .split('\n')
    .filter(isAppSource);

/** The namespaces of a file, without `common`, which every file can use. */
export const namespacesOf = (file: string): readonly string[] => {
  const area = AREAS.find(([pattern]) => pattern.test(file));
  return area ? (area.slice(1) as string[]) : [];
};
