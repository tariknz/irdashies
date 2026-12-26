import { defaultSessionBar } from '../sessionBar';
import {
  compoundProperties,
  numberOptions,
  timeFormatOptions,
} from './properties';
import { defineWidgetManifest } from './types';

export default defineWidgetManifest({
  id: 'relative',
  simulators: ['iracing', 'lmu'],
  name: 'Relative',
  category: 'Standings',
  enabled: true,
  layout: {
    x: 7,
    y: 674,
    width: 402,
    height: 300,
  },
  config: {
    manufacturerLogoStyle: 'colour',
    buffer: 3,
    useLivePosition: false,
    background: {
      opacity: 80,
    },
    foreground: {
      opacity: 70,
    },
    reactiveColumns: [],
    rowSeparators: false,
    position: {
      enabled: true,
    },
    carNumber: {
      enabled: true,
    },
    countryFlags: {
      enabled: true,
    },
    driverName: {
      enabled: true,
      showStatusBadges: true,
      reactiveStatusBadges: true,
      removeNumbersFromName: false,
    },
    teamName: {
      enabled: false,
    },
    pitStatus: {
      enabled: true,
      showPitTime: true,
      pitLapDisplayMode: 'lastPitLap',
    },
    carManufacturer: {
      enabled: true,
      hideIfSingleMake: false,
    },
    radio: {
      persistenceSeconds: 3,
    },
    lmuBadge: {
      enabled: true,
    },
    badge: {
      enabled: true,
      badgeFormat: 'license-color-rating-bw',
      lmuFormat: 'plates',
    },
    iratingChange: {
      enabled: false,
    },
    positionChange: {
      enabled: false,
    },
    delta: {
      enabled: true,
      precision: 2,
    },
    fastestTime: {
      enabled: false,
      timeFormat: 'full',
    },
    lastTime: {
      enabled: false,
      timeFormat: 'full',
    },
    compound: {
      enabled: false,
      displayMode: 'stack',
      history: 'current',
      iconStyle: 'original',
      showPitCount: false,
    },
    lapTimeDeltas: {
      enabled: false,
      numLaps: 3,
      decimalPlaces: 1,
    },
    avgLapTime: {
      enabled: false,
      numLaps: 5,
      timeFormat: 'mixed',
      excludePitLaps: false,
    },
    pushToPass: { enabled: false },
    // Off by default: only LMU reports these, so on iRacing the column
    // would be permanently blank.
    trackLimits: { enabled: false },
    // Off by default: no iRacing car has virtual energy, and iRacing
    // reports no per-car fuel either, so the column would be blank.
    lmuVirtualEnergy: { enabled: false },
    displayOrder: [
      'position',
      'carNumber',
      'countryFlags',
      'driverName',
      'driverTag',
      'teamName',
      'pitStatus',
      'carManufacturer',
      'lmuBadge',
      'badge',
      'iratingChange',
      'positionChange',
      'delta',
      'fastestTime',
      'lastTime',
      'compound',
      'lapTimeDeltas',
      'avgLapTime',
      'trackLimits',
      'lmuVirtualEnergy',
      'pushToPass',
    ],
    driverTag: { enabled: false },
    titleBar: {
      enabled: false,
      progressBar: {
        enabled: true,
      },
    },
    headerBar: { ...defaultSessionBar('header'), brakeBias: { enabled: true } },
    footerBar: defaultSessionBar('footer'),
    showOnlyWhenOnTrack: false,
    hideDriversInPitStall: false,
    sessionVisibility: {
      race: true,
      loneQualify: true,
      openQualify: true,
      practice: true,
      offlineTesting: true,
    },
    stylingOptions: {
      badge: false,
      statusBadges: false,
      columnHeaders: { enabled: false },
      driverPosition: { background: true },
      driverNumber: { background: true, border: true },
      flagContour: {
        enabled: false,
        borderWidth: 5,
      },
    },
  },
  properties: {
    ...compoundProperties,
    'avgLapTime.numLaps': {
      type: 'number',
      control: 'input',
      label: 'Laps to Average',
      description:
        'Uses the available laps until the selected count is recorded.',
      min: 1,
      max: 100,
      step: 1,
    },
    'avgLapTime.timeFormat': {
      type: 'enum',
      label: 'Time Format',
      options: timeFormatOptions,
    },
    'avgLapTime.excludePitLaps': {
      type: 'boolean',
      label: 'Exclude in-laps and out-laps',
      description:
        'Average the most recent eligible laps, skipping laps that include pit road. Opponent incident invalidations are not available in iRacing.',
    },
    buffer: {
      type: 'enum',
      control: 'select',
      label: 'Drivers to show around player',
      options: numberOptions(1, 10),
    },
    useLivePosition: {
      type: 'boolean',
      label: 'Use Live Position Standings',
      description:
        'If enabled, live telemetry will be used to compute driver positions. This may be less stable but will update live and not only on start/finish line.',
    },
    'radio.persistenceSeconds': {
      type: 'number',
      label: 'Radio Icon Duration',
      description:
        'How long the speaker icon keeps showing after a driver stops talking. Set to 0 to only show it while they are actively transmitting.',
      min: 0,
      max: 10,
      step: 0.5,
      units: 's',
    },
    'titleBar.enabled': { type: 'boolean', label: 'Show Title Bar' },
    'titleBar.progressBar.enabled': {
      type: 'boolean',
      label: 'Show Progress Bar',
    },
    'background.opacity': {
      type: 'number',
      label: 'Background Opacity',
      min: 0,
      max: 100,
      step: 1,
      units: '%',
    },
    'foreground.opacity': {
      type: 'number',
      label: 'Session Bar Opacity',
      min: 0,
      max: 100,
      step: 1,
      units: '%',
    },
    'delta.precision': {
      type: 'enum',
      control: 'select',
      label: 'Decimal places',
      description: 'Number of decimal places to display',
      options: numberOptions(0, 3),
    },
    'headerBar.enabled': { type: 'boolean', label: 'Show Header Bar' },
    'footerBar.enabled': { type: 'boolean', label: 'Show Footer Bar' },
    'stylingOptions.driverPosition.background': {
      type: 'boolean',
      label: 'Position Background',
      description:
        "Highlight the player's position cell with a colored background",
    },
    'stylingOptions.driverNumber.background': {
      type: 'boolean',
      label: 'Number Background',
      description: 'Show a colored background on the car number cell',
    },
    'stylingOptions.driverNumber.border': {
      type: 'boolean',
      label: 'Number Left Border',
      description: 'Show a colored left border on the car number cell',
    },
    'stylingOptions.badge': {
      type: 'boolean',
      label: 'Minimal License Badge',
      description: 'Use desaturated colors for the iRating/license badge',
    },
    'stylingOptions.statusBadges': {
      type: 'boolean',
      label: 'Minimal Status Badges',
      description:
        'Use muted borders for PIT, OUT, DNF and other status badges',
    },
    'stylingOptions.flagContour.enabled': {
      type: 'boolean',
      label: 'Show Flag Contour',
      description:
        'Draw a colored border around the widget when a session flag is active',
    },
    'stylingOptions.flagContour.borderWidth': {
      type: 'number',
      label: 'Border Width',
      description: 'Width of the flag contour border in pixels',
      min: 1,
      max: 10,
      step: 1,
    },
    showOnlyWhenOnTrack: {
      type: 'boolean',
      label: 'Show only when on track',
      description: 'If enabled, relatives will only be shown when driving',
    },
    hideDriversInPitStall: {
      type: 'boolean',
      label: 'Hide drivers in their pit stall',
      description:
        'If enabled, drivers parked in their pit stall are removed from the relative instead of scrolling past lap after lap. Drivers driving down pit road, entering or exiting, are still shown.',
    },
    'pitStatus.showPitTime': { type: 'boolean', label: 'Pit Time' },
    'pitStatus.pitLapDisplayMode': {
      type: 'enum',
      label: 'Pitlap display mode',
      options: [
        { value: 'lastPitLap', label: 'Last pit lap' },
        { value: 'lapsSinceLastPit', label: 'Laps since last pit' },
      ],
    },
    rowSeparators: {
      type: 'boolean',
      label: 'Row Separators',
      description: 'Draw a faint line under every driver row.',
    },
    'driverName.removeNumbersFromName': {
      type: 'boolean',
      label: 'Remove Numbers From Names',
    },
    'driverName.showStatusBadges': {
      type: 'boolean',
      label: 'Status Badges',
    },
    'driverName.reactiveStatusBadges': {
      type: 'boolean',
      label: 'Badges Add Width',
      description:
        'With Hide when empty on, status badges widen the name column. Uncheck to keep the name column at a fixed width.',
    },
    'carManufacturer.hideIfSingleMake': {
      type: 'boolean',
      label: 'Hide If Single Make',
    },
    'lapTimeDeltas.numLaps': {
      type: 'enum',
      label: 'Number of Laps to Show',
      options: numberOptions(1, 5),
    },
    'lapTimeDeltas.decimalPlaces': {
      type: 'enum',
      label: 'Decimal Places',
      options: numberOptions(1, 3),
    },
  },
});
