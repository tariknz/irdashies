export type FontWeightName =
  'light' | 'normal' | 'medium' | 'semibold' | 'bold' | 'extrabold';

export interface FontOption {
  id: string;
  label: string;
  /** CSS font-family value, matching the class in theme.css. */
  family: string;
  /** Weights the font does not ship, hidden from the weight picker. */
  missingWeights?: readonly FontWeightName[];
}

export const FONT_OPTIONS = [
  {
    id: 'lato',
    label: 'Lato',
    family: "'Lato', sans-serif",
    missingWeights: ['medium', 'semibold'],
  },
  { id: 'notosans', label: 'Noto Sans', family: "'Noto Sans', sans-serif" },
  { id: 'figtree', label: 'Figtree', family: "'Figtree', sans-serif" },
  { id: 'inter', label: 'Inter', family: "'Inter', sans-serif" },
  { id: 'roboto', label: 'Roboto', family: "'Roboto', sans-serif" },
  {
    id: 'barlowcondensed',
    label: 'Barlow Condensed',
    family: "'Barlow Condensed', sans-serif",
  },
  {
    id: 'chakrapetch',
    label: 'Chakra Petch',
    family: "'Chakra Petch', sans-serif",
    missingWeights: ['extrabold'],
  },
  { id: 'exo2', label: 'Exo 2', family: "'Exo 2 Variable', sans-serif" },
  {
    id: 'jetbrainsmono',
    label: 'JetBrains Mono',
    family: "'JetBrains Mono Variable', monospace",
  },
  {
    id: 'montserrat',
    label: 'Montserrat',
    family: "'Montserrat Variable', sans-serif",
  },
  {
    id: 'opensans',
    label: 'Open Sans',
    family: "'Open Sans Variable', sans-serif",
  },
  {
    id: 'orbitron',
    label: 'Orbitron',
    family: "'Orbitron Variable', sans-serif",
    missingWeights: ['light'],
  },
  {
    id: 'oswald',
    label: 'Oswald',
    family: "'Oswald Variable', sans-serif",
    missingWeights: ['extrabold'],
  },
  { id: 'poppins', label: 'Poppins', family: "'Poppins', sans-serif" },
  {
    id: 'rajdhani',
    label: 'Rajdhani',
    family: "'Rajdhani', sans-serif",
    missingWeights: ['extrabold'],
  },
  {
    id: 'robotomono',
    label: 'Roboto Mono',
    family: "'Roboto Mono Variable', monospace",
    missingWeights: ['extrabold'],
  },
  { id: 'saira', label: 'Saira', family: "'Saira Variable', sans-serif" },
  {
    id: 'sharetechmono',
    label: 'Share Tech Mono',
    family: "'Share Tech Mono', monospace",
    missingWeights: ['light', 'medium', 'semibold', 'bold', 'extrabold'],
  },
  {
    id: 'sourcesans3',
    label: 'Source Sans 3',
    family: "'Source Sans 3 Variable', sans-serif",
  },
  {
    id: 'teko',
    label: 'Teko',
    family: "'Teko Variable', sans-serif",
    missingWeights: ['extrabold'],
  },
  {
    id: 'titilliumweb',
    label: 'Titillium Web',
    family: "'Titillium Web', sans-serif",
    missingWeights: ['medium', 'extrabold'],
  },
] as const satisfies readonly FontOption[];

export type FontType = (typeof FONT_OPTIONS)[number]['id'];

export const DEFAULT_FONT_TYPE: FontType = 'lato';

const FONT_OPTION_BY_ID: ReadonlyMap<string, FontOption> = new Map(
  FONT_OPTIONS.map((option) => [option.id, option])
);

export const isFontType = (value: unknown): value is FontType =>
  typeof value === 'string' && FONT_OPTION_BY_ID.has(value);

export const getFontOption = (id: string | undefined): FontOption =>
  FONT_OPTION_BY_ID.get(id ?? DEFAULT_FONT_TYPE) ?? FONT_OPTIONS[0];

export const getMissingFontWeights = (
  id: string | undefined
): readonly FontWeightName[] => getFontOption(id).missingWeights ?? [];
