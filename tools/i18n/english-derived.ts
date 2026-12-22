/**
 * Texts the English files spell out in full where the source builds them from
 * pieces, such as `Move ${label} ${direction}` with left, right, up and down.
 * The pieces cannot be translated on their own, so there is one key for each
 * whole sentence.
 */
export interface Derived {
  file: string;
  /**
   * The sentence as the source has it, with `{{name}}` for each value. The
   * words the texts put there must be in the file. Without a template,
   * the texts are parts of a longer string, such as a page of HTML.
   */
  template?: string;
  texts: readonly string[];
  /** Where those words are, when that is another file. */
  words?: string;
  /** Each sentence of the texts has a key of its own, one count in each. */
  sentences?: true;
  /**
   * The other way round: the source has whole sentences with two counts. The
   * texts hold `{{inner}}`, which one of these texts with its own key fills.
   */
  inner?: readonly string[];
}

const RACE_PLAN =
  'src/frontend/components/Settings/sections/RacePlanSettings.tsx';
const REORDER =
  'src/frontend/components/Settings/components/ReorderControls.tsx';
const RULES =
  'src/frontend/components/Settings/sections/league/LeagueRuleList.tsx';
const LEAGUE =
  'src/frontend/components/Settings/sections/league/LeagueSettings.tsx';
const MENU_SORT =
  'src/frontend/components/Settings/components/MenuSortControl.tsx';
const SORT_NAMES = 'src/frontend/components/Settings/menuSort.ts';
const LAYOUT = 'src/frontend/components/Settings/sections/LayoutVisualizer.tsx';
const PIT_PROFILES =
  'src/frontend/components/Settings/sections/GantryPitStopSettings.tsx';
const SERVICE = 'src/frontend/domain/pitStops/serviceEstimate.ts';
const CLASHES = 'src/frontend/domain/racePlan/clashes.ts';

export const DERIVED: readonly Derived[] = [
  // Settings.
  {
    file: REORDER,
    template: 'Move {{label}} {{direction}}',
    texts: ['up', 'down', 'left', 'right'].map(
      (direction) => `Move {{label}} ${direction}`
    ),
  },
  {
    file: REORDER,
    template: 'Move {{direction}}',
    texts: ['Move up', 'Move down', 'Move left', 'Move right'],
  },
  {
    file: REORDER,
    template:
      '{{label}} moved {{direction}}. Position {{position}} of {{total}}.',
    texts: ['up', 'down', 'left', 'right'].map(
      (direction) =>
        `{{label}} moved ${direction}. Position {{position}} of {{total}}.`
    ),
  },
  {
    file: 'src/frontend/components/Settings/components/SessionBarItemsList.tsx',
    template: 'Wind speed on {{side}}',
    texts: ['Wind speed on left', 'Wind speed on right'],
  },
  {
    file: 'src/frontend/components/Settings/components/usePreviewResize.ts',
    template: 'Resize widget {{corner}}',
    texts: [
      'Resize widget top left',
      'Resize widget top right',
      'Resize widget bottom left',
      'Resize widget bottom right',
    ],
  },
  {
    file: LAYOUT,
    template: '{{label}} moved {{place}} in {{target}}.',
    texts: [
      '{{label}} moved first in {{target}}.',
      '{{label}} moved last in {{target}}.',
    ],
  },
  {
    file: LAYOUT,
    template: '{{label}} moved to the {{side}} of {{target}}.',
    texts: [
      '{{label}} moved to the left of {{target}}.',
      '{{label}} moved to the right of {{target}}.',
    ],
  },
  {
    file: MENU_SORT,
    words: SORT_NAMES,
    template: '{{mode}}. Click for {{next}}',
    texts: [
      'Alphabetical. Click for activated first',
      'Activated first. Click for by category',
      'By category. Click for alphabetical',
    ],
  },
  {
    file: MENU_SORT,
    template: 'Sort overlays: {{hint}}',
    texts: [
      'Sort overlays: Alphabetical. Click for activated first',
      'Sort overlays: Activated first. Click for by category',
      'Sort overlays: By category. Click for alphabetical',
    ],
  },
  {
    file: 'src/frontend/components/Settings/SettingsMenu.tsx',
    words: SORT_NAMES,
    template: 'Overlays, {{order}}',
    texts: [
      'Overlays, alphabetical',
      'Overlays, activated first',
      'Overlays, by category',
    ],
  },
  {
    file: RACE_PLAN,
    template: '{{status}}. The planning was not changed.',
    texts: [
      'iRacePlan rejected the API key. The planning was not changed.',
      'Could not reach iRacePlan. The planning was not changed.',
      'iRacePlan sent data irDashies could not read. The planning was not changed.',
    ],
  },
  {
    file: RACE_PLAN,
    template: '{{status}}. Showing the plan saved at {{time}}.',
    texts: [
      'Not loaded yet. Showing the plan saved at {{time}}.',
      'iRacePlan rejected the API key. Showing the plan saved at {{time}}.',
      'iRacePlan has no planning with this ID. Showing the plan saved at {{time}}.',
      'Could not reach iRacePlan. Showing the plan saved at {{time}}.',
      'iRacePlan sent data irDashies could not read. Showing the plan saved at {{time}}.',
    ],
  },
  {
    file: RULES,
    words: LEAGUE,
    template: 'Position of {{rule}}',
    texts: [
      'Position of rule {{number}}',
      'Position of hidden car rule {{number}}',
    ],
  },
  {
    file: RULES,
    words: LEAGUE,
    template: 'Find a {{rule}}',
    texts: ['Find a rule', 'Find a hidden car rule'],
  },
  {
    file: RULES,
    words: LEAGUE,
    template: 'No {{rule}}s yet.',
    texts: ['No rules yet.', 'No hidden car rules yet.'],
  },
  {
    file: RULES,
    words: LEAGUE,
    template: 'No {{rule}}s match “{{query}}”.',
    texts: [
      'No rules match “{{query}}”.',
      'No hidden car rules match “{{query}}”.',
    ],
  },
  {
    file: RULES,
    words: LEAGUE,
    template: '{{count}} {{rule}}s',
    texts: [
      '{{count}} rules',
      '{{count}} hidden car rules',
      '{{shown}} of {{count}} rules',
      '{{shown}} of {{count}} hidden car rules',
    ],
  },
  {
    file: LEAGUE,
    texts: [
      '{{count}} rule',
      '{{count}} hidden car rule',
      '{{shown}} of {{count}} rule',
      '{{shown}} of {{count}} hidden car rule',
    ],
  },
  {
    file: LEAGUE,
    texts: [
      'Imported {{count}} line: {{added}} added, {{updated}} updated, {{inner}}.',
      'Imported {{count}} lines: {{added}} added, {{updated}} updated, {{inner}}.',
      'Imported {{count}} line: {{added}} added, {{updated}} updated, {{inner}}, {{skipped}} skipped.',
      'Imported {{count}} lines: {{added}} added, {{updated}} updated, {{inner}}, {{skipped}} skipped.',
    ],
    inner: ['{{count}} class created', '{{count}} classes created'],
  },

  // Widgets.
  {
    file: 'src/frontend/components/Broadcast/Broadcast.tsx',
    texts: ['th', 'st', 'nd', 'rd'].map((ending) => `{{number}}${ending}`),
  },
  {
    file: 'src/frontend/components/BroadcastEvents/BroadcastEvents.tsx',
    template: '{{driver}} · Lap {{lap}}',
    texts: ['Lap {{lap}}'],
  },
  {
    file: 'src/frontend/components/Damage/components/DamageDisplay.tsx',
    template: '{{name}} warning active',
    texts: [
      'Oil warning active',
      'Fuel pressure warning active',
      'Engine warning active',
      'Water temp warning active',
    ],
  },
  {
    file: 'src/frontend/components/FuelCalculator/widgets/FuelCalculatorHeader.tsx',
    template: '{{confidence}} confidence',
    texts: [
      'high confidence',
      'medium confidence',
      'low confidence',
      'very-low confidence',
    ],
  },
  {
    file: 'src/frontend/components/FuelCalculator/widgets/FuelCalculatorConfidence.tsx',
    texts: [
      'Fuelling for <1>{{laps}}</1> laps (worst case)',
      'Lap count uncertain',
    ],
  },
  {
    file: 'src/frontend/components/Gantry/components/LapGraph/LapGraphView.tsx',
    template:
      'Seconds gained or lost against reference pace, from the first racing lap. Higher is better, and a flat line is running at that pace. Reference is {{reference}}.',
    texts: [
      "Seconds gained or lost against reference pace, from the first racing lap. Higher is better, and a flat line is running at that pace. Reference is the class leader's fastest lap so far.",
      "Seconds gained or lost against reference pace, from the first racing lap. Higher is better, and a flat line is running at that pace. Reference is the class leader's median green lap, excluding the opening lap.",
    ],
  },
  {
    file: SERVICE,
    template: 'Fuel {{litres}} L + {{tyres}}',
    texts: [
      'front tyres',
      'rear tyres',
      'left tyres',
      'right tyres',
      '4 tyres',
    ].map((tyres) => `Fuel {{litres}} L + ${tyres}`),
  },
  {
    file: SERVICE,
    template: '{{first}}{{rest}} only',
    texts: [
      'Front tyres only',
      'Rear tyres only',
      'Left tyres only',
      'Right tyres only',
      '4 tyres only',
    ],
  },
  {
    file: PIT_PROFILES,
    template: 'Imported {{cars}}.',
    texts: ['Imported {{count}} car.', 'Imported {{count}} cars.'],
  },
  {
    file: PIT_PROFILES,
    template: 'Imported {{cars}}. Skipped {{skipped}}: the limit is {{max}}.',
    texts: [
      'Imported {{count}} car. Skipped {{count}} car: the limit is {{max}}.',
      'Imported {{count}} cars. Skipped {{count}} cars: the limit is {{max}}.',
    ],
    sentences: true,
  },
  {
    file: 'src/frontend/components/Settings/sections/GantrySettings.tsx',
    texts: [
      '{{label}} (seconds)',
      '{{label}} ({{unit}})',
      '{{label}} ({{unit}} per second)',
    ],
  },
  {
    file: 'src/frontend/components/RejoinIndicator/RejoinIndicator.tsx',
    template: '{{action}} · {{count}} car',
    texts: ['Hold · {{count}} car', 'Caution · {{count}} car'],
  },
  {
    file: 'src/frontend/components/RejoinIndicator/RejoinIndicator.tsx',
    template: '{{action}} · {{count}} cars',
    texts: ['Hold · {{count}} cars', 'Caution · {{count}} cars'],
  },

  // Shared.
  {
    file: 'src/frontend/domain/racePlan/progressNotice.ts',
    template: 'This plan is for a different {{what}}',
    texts: [
      'This plan is for a different team',
      'This plan is for a different track',
      'This plan is for a different team and track',
    ],
  },
  {
    file: CLASHES,
    template: '{{what}} from {{from}}',
    texts: ['unavailable from {{from}}', 'maybe unavailable from {{from}}'],
  },
  {
    file: CLASHES,
    template: '{{what}} until {{until}}',
    texts: ['unavailable until {{until}}', 'maybe unavailable until {{until}}'],
  },
  {
    file: CLASHES,
    texts: [
      'unavailable {{from}}–{{until}}',
      'maybe unavailable {{from}}–{{until}}',
    ],
  },
  {
    file: 'src/frontend/utils/time.ts',
    texts: ['{{time}}h', '{{time}}min'],
  },
  {
    file: 'src/frontend/components/Standings/components/SessionBar/formatTotalTime.ts',
    texts: [
      '{{time}} hrs',
      '{{time}} mins',
      '{{time}} secs',
      '{{time}} h',
      '{{time}} m',
      '{{time}} s',
    ],
  },
  {
    // The Flag widget cuts the label at the first space for a narrow flag.
    file: 'src/frontend/utils/getFlag.tsx',
    texts: ['BLACK', 'BLUE', 'NO'],
  },

  // Main process.
  {
    file: 'src/app/webserver/componentServer.ts',
    texts: [
      'Full dashboard',
      'Single widgets',
      'This profile has no widgets.',
      'off on desktop',
    ],
  },
];

/** Words the simulators send, shown as they are, and recorded data with them. */
export const SIM_VALUES: readonly {
  file: string;
  values: readonly string[];
}[] = [
  {
    file: 'test-data/1772788167371/session.json',
    values: ['PRACTICE', 'WARMUP', 'FEATURE', 'HEAT 1'],
  },
  {
    file: 'test-data/1731639076383/session.json',
    values: ['QUALIFY', 'RACE', 'high usage', 'carry over'],
  },
  { file: 'test-data/1731667156475/session.json', values: ['clean'] },
  { file: 'test-data/1731390354633/session.json', values: ['slight usage'] },
  { file: 'test-data/1731750041464/session.json', values: ['low usage'] },
  {
    file: 'test-data/1731392546947/session.json',
    values: ['moderately low usage'],
  },
  { file: 'test-data/1731641231325/session.json', values: ['moderate usage'] },
  {
    file: 'test-data/1731663455602/session.json',
    values: ['moderately high usage'],
  },
];
