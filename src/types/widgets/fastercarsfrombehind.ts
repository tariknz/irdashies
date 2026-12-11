import { numberOptions } from './properties';
import { defineWidgetManifest } from './types';

export default defineWidgetManifest({
  id: 'fastercarsfrombehind',
  simulators: ['iracing', 'lmu'],
  name: 'Faster Cars From Behind',
  category: 'Spotter & Safety',
  menuLabel: 'Faster Cars Behind',
  enabled: false,
  layout: {
    x: 588,
    y: 44,
    width: 405,
    height: 120,
  },
  config: {
    distanceThreshold: -1.5,
    onlyShowFasterClasses: true,
    showOnlyWhenOnTrack: false,
    numberDriversBehind: 3,
    alignDriverBoxes: 'Top',
    closestDriverBox: 'Top',
    progressBarPosition: 'underRow',
    showClass: true,
    showClassPosition: true,
    showPosition: false,
    showName: true,
    removeNumbersFromName: false,
    showDistance: true,
    showBadge: false,
    displayOrder: ['class', 'driverName', 'badge', 'distance', 'position'],
    sessionVisibility: {
      race: true,
      loneQualify: false,
      openQualify: true,
      practice: true,
      offlineTesting: true,
    },
  },
  properties: {
    showClass: {
      type: 'boolean',
      label: 'Show Class',
      description: "Display the faster car's class.",
    },
    showClassPosition: {
      type: 'boolean',
      label: 'Show Position',
      description: "Display the driver's class position under the class.",
    },
    showPosition: {
      type: 'boolean',
      label: 'Show Position',
      description: "Display the driver's class position in its own column.",
    },
    showDistance: {
      type: 'boolean',
      label: 'Show Relative',
      description: 'Display the time gap to the faster car.',
    },
    showName: {
      type: 'boolean',
      label: 'Show Name',
      description: 'Display the driver name in the faster cars widget.',
    },
    removeNumbersFromName: {
      type: 'boolean',
      label: 'Remove Numbers From Names',
      description: 'Remove numbers from the displayed driver name.',
    },
    showBadge: {
      type: 'boolean',
      label: 'Rating',
      description:
        "Display the driver's iRacing licence and iRating, or their LMU rank.",
    },
    numberDriversBehind: {
      type: 'enum',
      label: 'Drivers Behind',
      options: numberOptions(1, 10),
      control: 'select',
    },
    alignDriverBoxes: {
      type: 'enum',
      label: 'Align Driver Boxes',
      options: [
        { value: 'Top', label: 'Align to Top of Widget' },
        { value: 'Bottom', label: 'Align to Bottom of Widget' },
      ],
      control: 'select',
    },
    closestDriverBox: {
      type: 'enum',
      label: 'Closest Driver',
      options: [
        { value: 'Top', label: 'Closest Driver at Top' },
        { value: 'Reverse', label: 'Closest Driver at Bottom' },
      ],
      control: 'select',
    },
    progressBarPosition: {
      type: 'enum',
      label: 'Progress Bar',
      description:
        'Show how close the faster car is as a bar under the row, or as a fill across the whole row.',
      options: [
        { value: 'underRow', label: 'Under the Row' },
        { value: 'fullRow', label: 'Across the Whole Row' },
      ],
      control: 'select',
    },
    onlyShowFasterClasses: {
      type: 'boolean',
      label: 'Only show faster classes',
      description:
        'If enabled, only cars from faster classes will be shown. Same-class competitors will be hidden.',
    },
    showOnlyWhenOnTrack: {
      type: 'boolean',
      label: 'Show only when on track',
      description: 'If enabled, faster cars will only be shown when driving',
    },
  },
});
