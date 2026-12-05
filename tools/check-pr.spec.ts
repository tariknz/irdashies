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
});
