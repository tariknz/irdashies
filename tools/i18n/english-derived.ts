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

const PIT_PROFILES =
  'src/frontend/components/Settings/sections/GantryPitStopSettings.tsx';
const SERVICE = 'src/frontend/domain/pitStops/serviceEstimate.ts';
const CLASHES = 'src/frontend/domain/racePlan/clashes.ts';

export const DERIVED: readonly Derived[] = [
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
