import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ESLint } from 'eslint';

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
