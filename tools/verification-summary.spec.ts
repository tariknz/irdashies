import { describe, expect, it, vi } from 'vitest';
import { verificationSummary } from './verification-summary.mjs';

const golden = 'test-data/telemetry/ai-race-10min.golden.json';
const metadata = 'test-data/telemetry/ai-race-10min.json';
const probe = (name: string, checkpoints = {}) => ({
  name,
  schemaVersion: 1,
  frameCount: 36000,
  rollingHash: 'original',
  checkpoints,
});

function compare(before: unknown, after: unknown, path = golden) {
  return verificationSummary(new Map([[path, 'M']]), (ref: string) =>
    ref === 'HEAD^1' ? before : after
  );
}

describe('PR verification summary', () => {
  it('matches probes by name and separates metadata, hash and checkpoint changes', () => {
    const stable = probe('stable');
    const summary = compare(
      {
        disconnectCount: 0,
        probes: [
          stable,
          probe('old'),
          probe('fuel', { first: { laps: [1, 2] }, gone: null }),
        ],
      },
      {
        disconnectCount: 1,
        probes: [
          {
            ...probe('fuel', { first: { laps: [1, 3] }, extra: false }),
            rollingHash: 'new',
            schemaVersion: 2,
            frameCount: 35999,
          },
          stable,
          probe('radio'),
        ],
      }
    );
    for (const change of [
      '`disconnectCount` `0` → `1`',
      'Probe order changed',
      '**Removed** `old`',
      '**Added** `radio`',
      '**`fuel`**',
      '`rollingHash` `"original"` → `"new"`',
      '`schemaVersion` `1` → `2`',
      '`frameCount` `36000` → `35999`',
      '1 checkpoint added — `extra`',
      '1 checkpoint removed — `gone`',
      '1 checkpoint changed — `first` (`laps[1]` `2` → `3`)',
    ])
      expect(summary).toContain(change);
    expect(summary).not.toContain('stable');
  });

  it('bounds checkpoint examples and distinguishes hash-only changes', () => {
    const points = Object.fromEntries(
      Array.from({ length: 70 }, (_, i) => [`session:${i}`, i])
    );
    const a = probe('fuel', points);
    const summary = compare(
      { probes: [a] },
      { probes: [{ ...a, rollingHash: 'new' }] }
    );
    expect(summary).toContain('rollingHash');
    expect(summary).not.toContain('checkpoint');
    const removed = compare({ probes: [a] }, { probes: [probe('fuel')] });
    expect(removed).toContain('70 checkpoints removed');
    expect(removed).toContain('(+66 more)');
  });

  it('reports key reordering without inventing a changed checkpoint', () => {
    const before = probe('fuel', { first: { a: 1, b: 2 } });
    const after = probe('fuel', { first: { b: 2, a: 1 } });
    expect(compare({ probes: [before] }, { probes: [after] })).toContain(
      'object key order'
    );
  });

  it('flags deletion and compares recording metadata without reading a deleted file', () => {
    const read = vi.fn((ref: string, path: string) =>
      path === golden
        ? { probes: [probe('fuel')] }
        : { tickRateHz: ref === 'HEAD' ? 120 : 60 }
    );
    const summary = verificationSummary(
      new Map([
        [golden, 'D'],
        [metadata, 'M'],
      ]),
      read
    );
    expect(read).not.toHaveBeenCalledWith('HEAD', golden);
    expect(summary).toContain('**Removed** `fuel`');
    expect(summary).toContain('`tickRateHz` `60` → `120`');
  });

  it('keeps file warnings visible when a golden cannot be compared', () => {
    const files = new Map([
      [golden, 'M'],
      ['tools/telemetry-replay/validator.ts', 'M'],
    ]);
    const summary = verificationSummary(files, () => JSON.parse('{'));
    expect(summary).toContain('Could not compare');
    expect(summary).toContain('validator.ts');
    const duplicate = { probes: [probe('fuel'), probe('fuel')] };
    expect(compare(duplicate, { probes: [] })).toContain('Could not compare');
  });

  it('flags verification mechanisms without reading recordings or executing changed code', () => {
    const paths = [
      'tools/telemetry-replay/fuel-probe.ts',
      'tools/architecture-lint.mjs',
      'eslint.config.mjs',
      '.github/workflows/ci.yml',
      '.github/workflows/pr-format.yml',
      '.signpath/artifact-configurations/initial.xml',
      'tools/signing/rebuild-squirrel.ps1',
      'tools/verification-summary.mjs',
      'tools/verify-platform.mjs',
      'test-data/telemetry/ai-race-10min.irdt',
    ];
    const read = vi.fn();
    const summary = verificationSummary(
      new Map(paths.map((path) => [path, 'M'])),
      read
    );
    for (const path of paths) expect(summary).toContain(path);
    expect(read).not.toHaveBeenCalled();
  });

  it('reports verification scripts without flagging unrelated commands', () => {
    const summary = compare(
      { scripts: { verify: 'npm run lint', start: 'old' } },
      {
        scripts: {
          'verify:telemetry': 'npm run test:replay:curated',
          start: 'new',
        },
      },
      'package.json'
    );
    expect(summary).toContain('`verify`');
    expect(summary).toContain('`verify:telemetry`');
    expect(summary).not.toContain('`start`');
  });

  it('only highlights relevant package scripts and stays quiet for routine changes', () => {
    expect(compare({ version: '1' }, { version: '2' }, 'package.json')).toBe(
      ''
    );
    expect(
      compare({ scripts: { lint: 'eslint' } }, {}, 'package.json')
    ).toContain('`lint`');
    expect(
      verificationSummary(new Map([['src/app/index.ts', 'M']]), vi.fn())
    ).toBe('');
  });

  it('keeps untrusted names inside code spans', () => {
    const summary = compare(
      { probes: [] },
      { probes: [probe('fuel`\n## Fake')] }
    );
    expect(summary).not.toContain('\n## Fake');
    expect(summary).toContain('fuel\\u0060\\u000a## Fake');
  });
});
