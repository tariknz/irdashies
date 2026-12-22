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
    file: 'src/frontend/utils/time.ts',
    texts: ['{{time}}h', '{{time}}min'],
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
