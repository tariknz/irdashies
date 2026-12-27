import {
  DEFAULT_AUDIO_OUTPUT_DEVICE_ID,
  DEFAULT_LAP_TRACE_COLORS,
  DEFAULT_LAP_TRACE_SOUND,
} from '../lapTrace';
import {
  DEFAULT_LAP_TRACE_LAYOUT_TREE,
  LAST_CORNER_DISPLAY_ORDER,
} from '../lapTraceLayout';
import { defineWidgetManifest } from './types';

export default defineWidgetManifest({
  id: 'laptrace',
  simulators: ['iracing', 'lmu'],
  name: 'Lap Trace',
  category: 'Lap Timing',
  enabled: false,
  layout: {
    x: 622,
    y: 740,
    width: 396,
    height: 120,
  },
  config: {
    version: 1,
    referenceSource: 'best',
    sessionBestMaxDrivers: 5,
    metersBehind: 200,
    metersAhead: 200,
    showThrottle: true,
    showBrake: true,
    showSpeed: true,
    showGearLabels: true,
    showBrakePointMarkers: true,
    showThrottlePointMarkers: true,
    showGhost: true,
    showAbs: true,
    absStyle: 'bar',
    showAbsBar: false,
    ghostOpacity: 1,
    driverOpacity: 1,
    referenceFilled: false,
    strokeWidth: 3,
    carLineColor: '#ffffff',
    colors: DEFAULT_LAP_TRACE_COLORS,
    showLastCornerTime: true,
    showLastCornerBrakeDelta: true,
    showLastCornerApexSpeed: true,
    showLastCornerTotalTime: false,
    lastCornerFlashFaster: false,
    lastCornerDisplayOrder: [...LAST_CORNER_DISPLAY_ORDER],
    lastCornerSpeedUnit: 'auto',
    lastCornerLabelStyle: 'name',
    lastCornerFontSize: 10,
    lastCornerLatestScale: 1.4,
    lastCornerCount: 3,
    cornerSpeedsColorComparison: false,
    brakeCueAudio: false,
    brakeCueOutputDeviceId: DEFAULT_AUDIO_OUTPUT_DEVICE_ID,
    brakeCueVolume: 0.6,
    brakeCueLeadSec: 0,
    // BRAKE_CUE_MIN_PEAK_DEFAULT. Low, so a car that logs little pressure
    // keeps its brake points; a light stabilising brush that slows the car
    // can count too, and 10-15% keeps those out. Saved configs store their
    // own, so this only reaches a new widget.
    brakeCueMinPeak: 0.05,
    sound: DEFAULT_LAP_TRACE_SOUND,
    brakeCueLastBar: 'top',
    brakeCueForceLine: false,
    // Configs saved before the layout editor get theirs from the
    // dashboard-load migration, built from their old settings, before this
    // default is merged in.
    layoutTree: DEFAULT_LAP_TRACE_LAYOUT_TREE,
    background: { opacity: 0.7 },
    showOnlyWhenOnTrack: true,
    sessionVisibility: {
      race: true,
      loneQualify: true,
      openQualify: true,
      practice: true,
      offlineTesting: true,
    },
  },
  properties: {
    referenceSource: {
      type: 'enum',
      label: 'Reference Source',
      description:
        'Which saved lap to plot. Your personal best is recorded automatically from your first clean lap on each track and car.',
      options: [
        { value: 'best', label: 'My best lap' },
        { value: 'optimal', label: 'My optimal lap (corner by corner)' },
        { value: 'manual', label: 'Imported .ibt lap' },
        { value: 'garage61', label: 'Garage 61 (imported lap)' },
        { value: 'session', label: 'Session best, same car (LMU)' },
      ],
      control: 'select',
    },
    sessionBestMaxDrivers: {
      type: 'number',
      label: 'Drivers Observed',
      description:
        'How many other drivers in your car are recorded at most: the quickest of them. Fewer drivers use less CPU in a race.',
      min: 1,
      max: 20,
      step: 1,
    },
    metersAhead: {
      type: 'number',
      label: 'Distance Ahead',
      description:
        'How much track ahead of the car is visible. Set this and Distance Behind unevenly to see further in one direction than the other.',
      min: 50,
      max: 600,
      step: 50,
      units: 'm',
    },
    showThrottle: {
      type: 'boolean',
      label: 'Throttle',
      description: 'Plot the throttle trace',
    },
    showBrake: {
      type: 'boolean',
      label: 'Brake',
      description: 'Plot the brake trace',
    },
    showSpeed: {
      type: 'boolean',
      label: 'Speed',
      description: "Plot speed, scaled to the reference lap's own range",
    },
    showGearLabels: {
      type: 'boolean',
      label: 'Gear Labels',
      description:
        'Show the gear number at each shift point in the reference lap',
    },
    showBrakePointMarkers: {
      type: 'boolean',
      label: 'Brake Points',
      description:
        "A dotted vertical line through the plot at the exact point the reference (and, while you're driving, your own lap) applied and released the brake. Interpolated between telemetry samples, so it's accurate to well under a metre \u2014 finer than the trace itself can be.",
    },
    showThrottlePointMarkers: {
      type: 'boolean',
      label: 'Throttle Points',
      description:
        'A dotted vertical line through the plot at the exact point the reference got back on the throttle.',
    },
    showGhost: {
      type: 'boolean',
      label: 'Input Trace',
      description:
        'Overlay the lap you are driving now, bright, on the same axes',
    },
    showAbs: {
      type: 'boolean',
      label: 'ABS',
      description:
        'Colour your brake trace where ABS took over, the same yellow the Input widget uses',
    },
    absStyle: {
      type: 'enum',
      label: 'ABS Style',
      description:
        "'Bar' fills your brake trace down to the axis where ABS engaged, the same as the Input Trace widget, and blends colour with a filled reference trace it overlaps. 'Overlay' just colours the line.",
      options: [
        { value: 'bar', label: 'Bar (fill under curve)' },
        { value: 'overlay', label: 'Overlay' },
      ],
      control: 'select',
    },
    showAbsBar: {
      type: 'boolean',
      label: 'ABS Strip',
      description:
        'Also mark where ABS engaged as a bar beneath the traces, easier to spot than the trace colour alone',
    },
    referenceFilled: {
      type: 'boolean',
      label: 'Fill Reference Under Curve',
      description:
        'Draw the reference throttle and brake as filled bars down to the axis instead of a line',
    },
    lastCornerLabelStyle: {
      type: 'enum',
      label: 'Corner Label',
      description:
        "Name uses the track's own corner names and wraps a long one over two lines. Turn number shows T1, T2 and so on instead, which keeps the rows compact; where a complex is split into several sections both styles letter them A, B, C.",
      options: [
        { value: 'name', label: 'Name' },
        { value: 'number', label: 'Turn number' },
      ],
      control: 'select',
    },
    lastCornerSpeedUnit: {
      type: 'enum',
      label: 'Min Speed Unit',
      options: [
        { value: 'auto', label: 'Auto (follow iRacing)' },
        { value: 'km/h', label: 'km/h' },
        { value: 'mph', label: 'mph' },
      ],
      control: 'select',
    },
    lastCornerFlashFaster: {
      type: 'boolean',
      label: 'Flash Faster Corners',
      description:
        'Flash the corner just finished in green when you drove it faster than the reference lap.',
    },
    lastCornerCount: {
      type: 'number',
      label: 'Corners Shown',
      description:
        'How many recent corners stay on screen. Through esses and chicanes the next corner often starts within a second, so more than one keeps a sequence readable.',
      min: 1,
      max: 5,
      step: 1,
    },
    cornerSpeedsColorComparison: {
      type: 'boolean',
      label: 'Color by Previous Lap',
      description:
        'Show the latest speed in green when it is faster than the previous lap and red when it is slower.',
    },
    brakeCueLastBar: {
      type: 'enum',
      label: 'Final Bar',
      description:
        'Which end the last bar sits at \u2014 the one that turns red at the brake point. The strip drains towards it.',
      options: [
        { value: 'top', label: 'Top' },
        { value: 'bottom', label: 'Bottom' },
      ],
    },
    brakeCueForceLine: {
      type: 'boolean',
      label: 'Force Horizontal Line',
      description:
        'Show the countdown as one horizontal line wherever it sits in the layout, for example when it is the only element.',
    },
    brakeCueAudio: {
      type: 'boolean',
      label: 'Countdown Sound',
      description:
        'Three beeps at 3, 2 and 1 second, then a distinct tone at the brake point.',
    },
    brakeCueLeadSec: {
      type: 'number',
      label: 'Brake point cue lead',
      description:
        'Adjusts how many seconds before the braking point the audio alert will trigger. It can be used to compensate for driver reaction time.',
      min: 0,
      max: 0.6,
      step: 0.1,
      units: 's',
    },
    strokeWidth: {
      type: 'number',
      label: 'Line Thickness',
      description: 'Stroke width of the reference traces',
      min: 1,
      max: 6,
      step: 1,
    },
    lastCornerFontSize: {
      type: 'number',
      label: 'Last Corner Text Size',
      description: 'Size of the corner time and apex speed readout',
      min: 8,
      max: 24,
      step: 1,
      units: 'px',
    },
    lastCornerLatestScale: {
      type: 'number',
      label: 'Latest Corner Size',
      description:
        'How much bigger the corner you just finished is drawn relative to the older ones behind it',
      min: 1,
      max: 2.5,
      step: 0.1,
      units: '\u00d7',
    },
    showOnlyWhenOnTrack: {
      type: 'boolean',
      label: 'Show only when on track',
      description: 'If enabled, inputs will only be shown when driving',
    },
  },
});
