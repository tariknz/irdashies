import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { checkPullRequest } from './check-pr.mjs';

const template = readFileSync('.github/pull_request_template.md', 'utf8');
const performanceNote = 'No hot path change. Only the storage writer changed.';
const filled = template
  .replace('- [ ] Bug fix', '- [x] Bug fix')
  .replace('## Screenshots', performanceNote + '\n\n## Screenshots')
  .replace(
    '## Description',
    '## Description\n\nPreserve the latest saved laps.'
  );
const screenshots = (before: string, after: string) =>
  filled
    .replace('### After', before + '\n\n### After')
    .replace('## Type of Change', after + '\n\n## Type of Change');
const valid = screenshots(
  '',
  'No visual change. Only the storage writer changed.'
);
const attachment =
  'https://github.com/user-attachments/assets/12345678-abcd-4321-bbbb-123456789abc';
const beforeImage = '![Before](' + attachment + ')';
const afterImage = '<img width="480" src="' + attachment + '" alt="After" />';
describe('PR format', () => {
  it.each([
    '',
    performanceNote,
    'Only visible rows subscribe. The selector skips unchanged lap times.',
  ])(
    'allows routine changes and hot-path notes without benchmarks %#',
    (note) => {
      expect(
        checkPullRequest(
          'fix: preserve saved laps',
          valid.replace(performanceNote, note),
          template
        )
      ).toEqual([]);
    }
  );
  it('accepts PRs using the previous performance guidance', () => {
    const body = valid.replace(
      /<!-- Leave blank for routine changes.*?-->/,
      '<!-- For hot paths, link the benchmark report or compare base and candidate CPU, memory growth, telemetry p99, frames over 50 ms and delivery Hz. Otherwise write "No hot path change." and explain why. -->'
    );
    expect(
      checkPullRequest('fix: preserve saved laps', body, template)
    ).toEqual([]);
  });
  it.each([
    'perf: reduce renders',
    'perf(rows): reduce renders',
    'perf!: reduce renders',
  ])('requires evidence for %s even when only Bug fix is checked', (title) => {
    expect(checkPullRequest(title, valid, template)).toHaveLength(1);
    expect(
      checkPullRequest(
        title,
        valid.replace(performanceNote, 'Renders per lap: 120 → 40'),
        template
      )
    ).toEqual([]);
  });
  it.each([
    ['', false],
    [performanceNote, false],
    ['No hot path change.', false],
    ['Benchmark pending.', false],
    ['<!-- Before 120, after 40. https://example.org/report -->', false],
    ['<!-- Before 120, after 40. --!>', false],
    ['<!-- note --!> Before 120, after 40.', true],
    ['Before 120 renders per lap, after pending.', false],
    ['Renders per lap before 120, after 40.', true],
    [
      'Before/after renders per lap on the same replay:\nBefore: 120\nAfter: 40',
      true,
    ],
    ['Base vs candidate on the same replay:\nBase: 120\nCandidate: 40', true],
    ['Before/after renders per lap:\nBefore: pending\nAfter: 40', false],
    [
      'Before: 120 renders per lap\nAfter: reran the baseline replay; 40 renders per lap.',
      true,
    ],
    [
      'Before/after renders per lap:\nBefore: pending. Ran 3 warmup laps.\nAfter: 40',
      false,
    ],
    ['Before: 120\nAfter: pending (3 warmup laps).', false],
    ['Base: CPU 3.2%\nCandidate: CPU 2.5%', true],
    ['**Before**: 120 renders\n**After**: 40 renders', true],
    ['Before: unavailable. Ran 3 warmup laps.\nAfter: 40', false],
    ['CPU dropped from 3.2% to 2.5%.', true],
    ['Baseline: 5 ms. Candidate: 3 ms.', true],
    [
      '| Metric | Before | After |\n| --- | --- | --- |\n| CPU | 3% | 2% |',
      true,
    ],
    [
      'Compare base and candidate CPU, memory, p99, frames over 50 ms and 25 Hz delivery.',
      false,
    ],
    ['[Branch comparison](https://example.org/report)', true],
    [
      '| Build | CPU | Memory MB/min | p99 ms | Frames >50 ms | Delivery Hz |\n' +
        '| --- | --- | --- | --- | --- | --- |\n' +
        '| Base | 3% | 1 | 2 | 0.02% | 25 |\n' +
        '| Candidate | 2% | 0 | 1 | 0.01% | 25 |',
      true,
    ],
    [
      'Base vs candidate: CPU 3% to 2%, memory 1 to 0 MB/min, telemetry p99 2 to 1 ms, frames over 50 ms 0.02% to 0.01%, delivery 25 to 25 Hz.',
      true,
    ],
  ] as const)(
    'checks evidence for the performance improvement box %#',
    (note, accepted) => {
      const body = valid
        .replace(
          '- [ ] Performance improvement',
          '- [X] Performance improvement'
        )
        .replace(performanceNote, note);
      expect(
        checkPullRequest('fix: preserve saved laps', body, template)
      ).toHaveLength(accepted ? 0 : 1);
      expect(
        checkPullRequest('fix: preserve saved laps', body, template, {
          draft: true,
        })
      ).toEqual([]);
    }
  );
  it.each([
    [beforeImage, afterImage, true],
    [beforeImage + ' Original layout.', afterImage + ' Updated layout.', true],
    ['Original layout\n' + beforeImage, 'Updated layout\n' + afterImage, true],
    ['Original\n  ' + beforeImage, 'Updated\n   ' + afterImage, true],
    ['New UI.', 'Caption\n<!-- note\n--> ' + afterImage, true],
    ['New UI.', 'Caption\n<!-- note --!>\n' + afterImage, true],
    ['New UI.', 'Caption\n<!--\n' + afterImage + '\n--!>', false],
    ['<!-- note --!> New UI.', afterImage, true],
    ['New UI.', 'Caption\n    <!--\n' + beforeImage + '\n-->', false],
    ['New UI.', 'Caption\n    <!--\n' + beforeImage, true],
    ['New UI.', 'Caption\n\t<!--\n' + afterImage + '\n--!>', false],
    ['New UI.', 'Caption <!-- hidden\n' + afterImage + '\n--!>', false],
    ['New UI.', 'Caption <!-- hidden\n--!>\n' + afterImage, true],
    ['New UI.', 'Caption <!-- note\n-->' + afterImage, true],
    ['New UI.', 'Caption <!-- note\n--!> ' + beforeImage, true],
    [
      'New UI.',
      '<!-- first --> <!-- second\n  ' + beforeImage + '\n-->',
      false,
    ],
    ['New UI.', '<!-- first --> <!-- second -->\n' + afterImage, true],
    ['New UI.', '<!-- first --> <!-- second\n-->\n' + afterImage, false],
    ['New UI.', '<!-- first --> <!-- second --> ' + afterImage, true],
    ['New UI.', '<!-- first\n--> <!-- second\n' + afterImage + '\n-->', false],
    ['New UI.', 'Caption\n\n    <!--\n' + afterImage, true],
    ['New UI.', 'Caption\n    ' + beforeImage, true],
    ['New UI.', '#### Example\n    ' + beforeImage, false],
    ['New UI.', 'Caption\n===\n    ' + beforeImage, false],
    ['New UI.', 'Caption\n* * *\n    ' + beforeImage, false],
    ['New UI.', 'Caption\n```\n```\n    ' + beforeImage, false],
    ['New UI.', 'Caption: `<!--`\n' + afterImage, true],
    ['New UI.', 'Caption: ``a ` and <!--``\n' + afterImage, true],
    ['New UI.', 'Caption: ` <!--\n' + afterImage + '\n-->', false],
    ['New UI.', 'Caption: `<!--` <!--\n' + afterImage + '\n-->', false],
    ['New UI.', '    ' + afterImage, false],
    ['New UI.', 'Caption\n\n\t' + beforeImage, false],
    ['New UI.', '```md\n' + beforeImage + '\n```', false],
    ['New UI.', '  ~~~html\r\n' + afterImage + '\r\n  ~~~', false],
    ['New UI.', '````\n```\n~~~\n' + afterImage + '\n````', false],
    ['New UI.', '```\n<!--\n````\n' + afterImage, true],
    ['New UI.', '<!--\n```\n-->\n' + afterImage, true],
    ['New UI.', 'Caption\n~~~\n' + afterImage, false],
    ['```\n' + beforeImage + '\n```', afterImage, false],
    ['New UI.', '- ~~~\n  ' + beforeImage + '\n  ~~~', false],
    ['New UI.', '1. ```html\n   ' + afterImage + '\n   ```', false],
    ['New UI.', '- ~~~\n  example\n  ~~~\n\n' + afterImage, true],
    ['New UI.', '- ~~~\n  example\n  ~~~\n    ' + beforeImage, true],
    ['New UI.', '- ~~~\n  example\n  ~~~\n      ' + beforeImage, false],
    ['New UI.', '- ~~~\n  example\n\n' + afterImage, true],
    ['New UI.', '- - ~~~\n    ' + beforeImage + '\n    ~~~', false],
    ['New UI.', '1. - ```\n     ' + afterImage + '\n     ```', false],
    ['New UI.', '- - ~~~\n  ' + beforeImage, true],
    ['New UI.', '- 1. ~~~\n    ' + beforeImage, true],
    ['New UI.', '1.\t-\t~~~\n\t' + afterImage, true],
    ['New UI.', '-\t~~~\n   ' + beforeImage, true],
    ['New UI.', '-\t~~~\n\t' + afterImage + '\n\t~~~', false],
    ['New UI.', '1.\t~~~\n   ' + afterImage, true],
    ['New UI.', 'Caption: `\n  ' + beforeImage + '\n`', false],
    ['New UI.', 'Caption: ``\n  ' + afterImage + '\n``', false],
    ['New UI.', 'Caption: `\n  ' + beforeImage, true],
    ['New UI.', 'Caption: `\n  ' + beforeImage + '\n\n`', true],
    ['New UI.', 'Caption \\<!-- literal\n' + beforeImage, true],
    ['New UI.', 'Caption \\\\<!-- hidden\n' + beforeImage + '\n-->', false],
    ['New UI.', 'Caption \\\\`<!--`\n' + beforeImage, true],
    ['New UI.', 'Caption \\`<!-- hidden\n' + beforeImage + '\n-->', false],
    ['New UI.', '<!-- note --> Caption\n    ' + beforeImage, false],
    ['New UI.', '<!-- note --> Caption\n  ' + beforeImage, true],
    [
      '![Before](https://example.org/before.png) Original layout.',
      afterImage,
      false,
    ],
    ['New UI.', afterImage, true],
    ['New UI.', 'Right-hand camera selector\n' + afterImage, true],
    ['', 'No visual change. Only tests changed.', true],
    ['', 'No visual change.', false],
    ['', 'No visual change. <!-- explain why -->', false],
    ['', 'No visual change. <!-- first -->\n<!-- second -->', false],
    ['', 'No visual change. <!-- unfinished', false],
    ['', 'No visual change. <!-- context --> Only tests changed.', true],
    ['', afterImage, false],
    [beforeImage, 'Looks correct.', false],
    ['![Before](./before.png)', afterImage, false],
    ['New UI.', '<!-- ' + afterImage + ' -->', false],
    ['New UI.', 'Updated layout\n<!--\n' + afterImage + '\n-->', false],
  ] as const)(
    'checks published screenshot evidence %#',
    (before, after, accepted) => {
      expect(
        checkPullRequest(
          'fix: preserve saved laps',
          screenshots(before, after),
          template
        )
      ).toHaveLength(accepted ? 0 : 1);
    }
  );
  it('permits pending screenshot uploads while a PR is a draft', () => {
    expect(
      checkPullRequest('fix: preserve saved laps', filled, template, {
        draft: true,
      })
    ).toEqual([]);
    expect(
      checkPullRequest('fix: preserve saved laps', filled, template)
    ).toHaveLength(1);
  });
  it('accepts inline references to the template headings', () => {
    const body = valid.replace(
      'Preserve the latest saved laps.',
      'Validate the ## Type of Change and ## Checklist sections.'
    );
    expect(
      checkPullRequest('fix: preserve saved laps', body, template)
    ).toEqual([]);
  });
  it('requires a checked type from the template', () => {
    const body = valid.replace(
      '- [x] Bug fix',
      '- [x] Ran tests\n- [ ] Bug fix'
    );
    expect(
      checkPullRequest('fix: preserve saved laps', body, template)
    ).toEqual(['Select the applicable type of change.']);
  });
  it('allows details in the description and unchecked manual validation', () => {
    expect(
      checkPullRequest(
        'fix: preserve saved laps',
        valid.replace('## Screenshots', '### Verification\n\n## Screenshots'),
        template
      )
    ).toEqual([]);
  });
  it('requires a conventional title, template sections and a selected type', () => {
    expect(
      checkPullRequest('update', template.replace('### Before', ''), template)
    ).toHaveLength(5);
  });
  it.each([
    ['<!-- first -->\n<!-- second\nline -->', false],
    ['<!-- unfinished', false],
    ['<!-- first --><!-- second --> Fixed saved laps.', true],
    ['<!-- note --!> Fixed saved laps.', true],
    ['Fixed saved laps. <!-- implementation detail -->', true],
  ] as const)(
    'recognizes visible description content in %s',
    (content, visible) => {
      const body = valid.replace('Preserve the latest saved laps.', content);
      const errors = checkPullRequest(
        'fix: preserve saved laps',
        body,
        template
      );
      expect(
        errors.includes('Describe the change in the Description section.')
      ).toBe(!visible);
    }
  );
});
