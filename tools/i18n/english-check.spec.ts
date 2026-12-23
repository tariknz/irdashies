// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { checkDerived, checkEnglish, runEnglishCheck } from './english-check';
import { readCatalogues, type Catalogues } from './english-catalogue';
import { coverage } from './english-coverage';
import { readAppSource, readSource, type SourceFile } from './english-source';

// Reading the whole app takes several seconds, more on a busy machine.
const WHOLE_APP_TIMEOUT = 120_000;

describe('English files', () => {
  const root = process.cwd();
  let app: SourceFile[] | undefined;
  const appSource = () => (app ??= readAppSource(root));

  it(
    'still say what the app says',
    () => {
      expect(runEnglishCheck(root, appSource())).toEqual([]);
    },
    WHOLE_APP_TIMEOUT
  );

  it(
    'have a key for every text the app shows',
    () => {
      const report = coverage(readCatalogues(root), appSource());
      expect(report.missing).toEqual([]);
      const unusedRules = [...report.ignored]
        .filter(([, count]) => count === 0)
        .map(([rule]) => rule.reason);
      expect(unusedRules).toEqual([]);
    },
    WHOLE_APP_TIMEOUT
  );
});

const FUEL = 'src/frontend/components/FuelCalculator/Example.tsx';
const RADAR = 'src/frontend/components/Radar/Example.tsx';

const check = (
  catalogues: Catalogues,
  files: Record<string, string>,
  options: Parameters<typeof checkEnglish>[2] = {}
) =>
  checkEnglish(
    catalogues,
    Object.entries(files).map(([file, source]) => readSource(file, source)),
    { derived: [], simValues: [], ...options }
  );

describe('English check', () => {
  const catalogues = { 'widgets/fuel': { 'grid.empty': 'No laps yet' } };

  it('accepts the wording of the app', () => {
    expect(
      check(catalogues, {
        [FUEL]: 'export const A = () => <p>No laps yet</p>;',
      })
    ).toEqual([]);
  });

  it('reports a changed wording', () => {
    expect(
      check(catalogues, {
        [FUEL]: 'export const A = () => <p>No laps so far</p>;',
      })
    ).toEqual([
      'widgets/fuel:grid.empty: the app no longer says "No laps yet"',
    ]);
  });

  it('is not misled by the same words in another widget', () => {
    expect(
      check(catalogues, {
        [FUEL]: 'export const A = () => <p>No laps so far</p>;',
        [RADAR]: 'export const B = () => <p>No laps yet</p>;',
      })
    ).toHaveLength(1);
  });

  it('is not misled by a longer text that contains the words', () => {
    expect(
      check(catalogues, {
        [FUEL]: 'export const A = () => <p>No laps yet, keep driving</p>;',
      })
    ).toHaveLength(1);
  });

  it('compares sentences with values, markup and entities', () => {
    const files = {
      [FUEL]: `export const A = ({ laps }) => (
        <p>
          You can&apos;t finish: <strong>{laps}</strong> laps
          short
        </p>
      );`,
    };
    const key = (text: string) => ({ 'widgets/fuel': { short: text } });
    expect(
      check(key("You can't finish: <1>{{laps}}</1> laps short"), files)
    ).toEqual([]);
    expect(
      check(key("You can't finish: <1>{{laps}}</1> laps left"), files)
    ).toHaveLength(1);
  });

  it('leaves a key alone once the app reads it', () => {
    expect(
      check(catalogues, {
        [FUEL]: `export const A = () => <p>{t('grid.empty')}</p>;`,
      })
    ).toEqual([]);
  });

  it('leaves a key alone only in the files its reader uses', () => {
    const both = {
      'widgets/fuel': { 'settings.page.title': 'Fuel Calculator' },
      'widgets/radar': { 'settings.page.title': 'Radar' },
    };
    const reported = check(both, {
      [FUEL]: 'export const A = () => <p>Fuel</p>;',
      [RADAR]: `export const B = () => <p>{t('settings.page.title')}</p>;`,
    });
    expect(reported).toEqual([
      'widgets/fuel:settings.page.title: the app no longer says "Fuel Calculator"',
    ]);
    // A key named with its file counts for that file.
    expect(
      check(both, {
        [FUEL]: 'export const A = () => <p>Fuel</p>;',
        [RADAR]: `export const B = () => <p>{t('widgets/fuel:settings.page.title')}</p>;`,
      })
    ).toEqual([
      'widgets/radar:settings.page.title: the app no longer says "Radar"',
    ]);
  });

  it('leaves translated widgets alone', () => {
    const files = { [FUEL]: 'export const A = () => <p>Other</p>;' };
    expect(check(catalogues, files)).toHaveLength(1);
    expect(check(catalogues, files, { translatedWidgets: ['fuel'] })).toEqual(
      []
    );
  });

  it('reports a derived text whose template or word changed', () => {
    const problems = (source: string) =>
      checkDerived(new Map([[FUEL, readSource(FUEL, source)]]), [
        {
          file: FUEL,
          template: 'Clear {{name}} history',
          texts: ['Clear fuel history'],
        },
      ]);
    const source =
      "const NAMES = { a: 'fuel' }; const label = `Clear ${name} history`;";
    expect(problems(source)).toEqual([]);
    expect(problems(source.replace('Clear', 'Delete'))).toHaveLength(1);
    expect(problems(source.replace("'fuel'", "'tyre'"))).toHaveLength(1);
  });
});

describe('coverage', () => {
  const source = [
    readSource(
      FUEL,
      `export const A = () => (
        <p title="Fuel left">No laps yet</p>
      );`
    ),
  ];

  it('lists visible text without a key', () => {
    const report = coverage(
      { common: {}, 'widgets/fuel': { empty: 'No laps yet' } },
      source,
      [],
      []
    );
    expect(report.covered).toBe(1);
    expect(report.missing.map(({ text }) => text)).toEqual(['Fuel left']);
  });

  it('counts ignored text under its rule', () => {
    const rule = { reason: 'Example', text: /^Fuel left$/ };
    const report = coverage(
      { common: { empty: 'No laps yet' } },
      source,
      [],
      [rule]
    );
    expect(report.missing).toEqual([]);
    expect(report.ignored.get(rule)).toBe(1);
  });
});
