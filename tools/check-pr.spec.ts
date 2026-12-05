import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { checkPullRequest } from './check-pr.mjs';

const template = readFileSync('.github/pull_request_template.md', 'utf8');
const valid = template
  .replace('- [ ] Bug fix', '- [x] Bug fix')
  .replace(
    '## Description',
    '## Description\n\nPreserve the latest saved laps.'
  );
describe('PR format', () => {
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
    ).toHaveLength(4);
  });
  it.each([
    ['<!-- first -->\n<!-- second\nline -->', false],
    ['<!-- unfinished', false],
    ['<!-- first --><!-- second --> Fixed saved laps.', true],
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
