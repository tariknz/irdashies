import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import {
  readTranslatedWidgets,
  WIDGET_SECTIONS,
} from './architecture-lint.mjs';

const lint = new ESLint();
const cases = [
  [
    'src/app/storage/fixture.ts',
    'architecture/async-storage',
    "import { readFileSync as read } from 'node:fs'; read('file');",
    "import { readFile as read } from 'node:fs/promises'; void read('file');",
  ],
  [
    'src/frontend/components/TrackMap/fixture.ts',
    'architecture/widget-imports',
    "export type { Sample } from '../SectorDelta/sample';",
    "export type { Sample } from './sample';",
  ],
  [
    'src/frontend/components/TrackMap/hooks/fixture.ts',
    'architecture/widget-imports',
    "void import('@irdashies/frontend/components/SectorDelta/sample');",
    "void import('../sample');",
  ],
  [
    'src/frontend/components/TrackMap/fixture.tsx',
    'architecture/plain-ui-text',
    'export const Label = () => <span>' +
      String.fromCodePoint(0x1f3c1) +
      '</span>;',
    'export const Label = () => <span>Finish</span>;',
  ],
  [
    'src/app/storage/fixture.ts',
    'no-restricted-imports',
    "import type { Sample } from '../processors/sample';",
    "import type { Sample } from '../../types/sample';",
  ],
  [
    'src/app/processors/SampleProcessor.ts',
    '@typescript-eslint/no-restricted-imports',
    "import { readFile } from 'node:fs/promises';",
    "import type { Sample } from '../storage/sample';",
  ],
  [
    'src/app/bridge/fixture.ts',
    'no-restricted-properties',
    "contextBridge.exposeInMainWorld('sample', {});",
    "defineBridge('sample', {});",
  ],
  [
    'src/app/fixture.ts',
    'no-restricted-syntax',
    'new BrowserWindow({ webPreferences: { contextIsolation: false } });',
    'new BrowserWindow({ webPreferences: { contextIsolation: true } });',
  ],
];

for (const [filePath, rule, invalid, valid] of cases) {
  test(rule + ' in ' + filePath, async () => {
    for (const [source, expected] of [
      [invalid, true],
      [valid, false],
    ]) {
      const [result] = await lint.lintText(source, { filePath });
      assert.equal(result.fatalErrorCount, 0);
      assert.equal(
        result.messages.some((message) => message.ruleId === rule),
        expected
      );
    }
  });
}

const RULE = 'architecture/translated-ui-text';
const WEATHER = 'src/frontend/components/Weather/fixture.tsx';
const SETTINGS = 'src/frontend/components/Settings/sections';
const PARTS = 'src/frontend/components/Settings/components';

/** The texts the rule reports, with `options` in place of the real list. */
async function rawTexts(code, filePath, options) {
  const linter = new ESLint(
    options && { overrideConfig: { rules: { [RULE]: ['error', options] } } }
  );
  const [result] = await linter.lintText(code, { filePath });
  assert.equal(result.fatalErrorCount, 0);
  return result.messages
    .filter((message) => message.ruleId === RULE)
    .map((message) => /'(.*)'/.exec(message.message)[1]);
}

test(RULE + ' finds text wherever it is drawn', async () => {
  const code = `
    const items = [{ id: 'wind', label: 'Wind speed' }, { text: 'Gust' }];
    const draw = (ctx) => ctx.fillText('CAR LEFT', 0, 0);
    export const Label = ({ wet, name, count }) => (
      <section title="Track state" aria-label={wet ? 'Wet track' : t('dry')}>
        Humidity
        <>{wet && 'Raining'}</>
        <b>{\`\${count} laps left\`}</b>
        <i>{\`\${wet ? 'Soaked' : 'Damp'}\`}</i>
        <Row helpText={'Shown to ' + name} />
      </section>
    );`;
  assert.deepEqual(
    (await rawTexts(code, WEATHER, { translatedWidgets: ['weather'] })).sort(),
    [
      'CAR LEFT',
      'Damp',
      'Gust',
      'Humidity',
      'Raining',
      'Shown to',
      'Soaked',
      'Track state',
      'Wet track',
      'Wind speed',
      'laps left',
    ]
  );
});

test(RULE + ' ignores symbols, numbers, units, names and code', async () => {
  const code = `
    const styles = { label: 'text-white p-2', title: 'font-bold' };
    const items = [{ id: 'Wind speed', label: 'weather.wind', text: 'white' }];
    export const Label = ({ type, name, t }) => (
      <div className="flex Track state" data-kind="Wet track" title={name}>
        12.5 °C · P1 / 3 — km/h &nbsp; iR SR ABS %
        {type === 'Offline Testing' ? '—' : '+1.2'}
        {t('humidity')} {t('laps', { count: 2 })} {\`\${name}: 5 L\`}
        <img src="https://example.com/Some path" alt="" />
        <a href="/">https://example.com/Some-path</a> <b>dashboard.json</b>
        <style>{\`.track panel { display: none; }\`}</style>
        <Row label={\`widget.\${type}.name\`} title={\`widget:\${name}\`} />
      </div>
    );`;
  assert.deepEqual(
    await rawTexts(code, WEATHER, { translatedWidgets: ['weather'] }),
    []
  );
});

test(RULE + ' is limited to what is translated', async () => {
  const code = 'export const Label = () => <b>Lap time</b>;';
  const count = async (file, options) =>
    (await rawTexts(code, file, options)).length;
  const map = 'src/frontend/components/TrackMap/fixture.tsx';
  // The interface of Settings and the weather widget are translated.
  assert.equal(await count(WEATHER), 1);
  assert.equal(await count(`${SETTINGS}/WeatherSettings.tsx`), 1);
  assert.equal(await count(`${SETTINGS}/AboutSettings.tsx`), 1);
  assert.equal(await count(`${PARTS}/ConfirmDialog.tsx`), 1);
  // An unlisted widget keeps its own text, on its display and its settings.
  const none = { interface: true, translatedWidgets: [] };
  assert.equal(await count(`${PARTS}/PitLaneCalibrationSettings.tsx`, none), 0);
  // A listed widget covers its display and its settings.
  const weather = { translatedWidgets: ['weather'] };
  assert.equal(await count(WEATHER, weather), 1);
  assert.equal(await count(`${SETTINGS}/WeatherSettings.tsx`, weather), 1);
  assert.equal(await count(map, weather), 0);
  // TrackMap holds two widgets, and shares files between them.
  assert.equal(await count(map, { translatedWidgets: ['map'] }), 0);
  assert.equal(await count(map, { translatedWidgets: ['map', 'flatmap'] }), 1);
  // Translating the interface leaves the pages of unlisted widgets alone.
  const ui = { interface: true, translatedWidgets: [] };
  assert.equal(await count(`${SETTINGS}/AboutSettings.tsx`, ui), 1);
  assert.equal(await count(`${SETTINGS}/WeatherSettings.tsx`, ui), 0);
  assert.equal(await count(WEATHER, ui), 0);
});

test('the widgets of each settings file and the translated list exist', () => {
  const components = new URL('../src/frontend/components/', import.meta.url);
  const ids = readdirSync(components)
    .map((folder) => new URL(`${folder}/widget.ts`, components))
    .filter((file) => existsSync(file))
    .flatMap((file) => [
      ...readFileSync(file, 'utf8').matchAll(/\bid:\s*'([^']+)'/g),
    ])
    .map(([, id]) => id);
  for (const [section, widgets] of Object.entries(WIDGET_SECTIONS)) {
    const path = new URL(`Settings/sections/${section}`, components);
    assert.ok(existsSync(path) || existsSync(`${fileURLToPath(path)}.tsx`));
    for (const id of widgets) assert.ok(ids.includes(id), `${section}: ${id}`);
  }
  const covered = new Set(Object.values(WIDGET_SECTIONS).flat());
  assert.deepEqual(
    ids.filter((id) => !covered.has(id)),
    []
  );
  assert.ok(readTranslatedWidgets().every((id) => ids.includes(id)));
  assert.deepEqual(
    readTranslatedWidgets(
      "export const TRANSLATED_WIDGETS: readonly WidgetId[] = [\n  'fuel', // 'map'\n  'wind',\n];"
    ),
    ['fuel', 'wind']
  );
});
