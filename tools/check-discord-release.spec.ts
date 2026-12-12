import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { checkDiscordRelease } from './check-discord-release.mts';

const url = 'https://github.com/tariknz/irdashies/releases/tag/v3.1.1';
const check = (body: string) => checkDiscordRelease(body, 'v3.1.1');

describe('Discord release announcement', () => {
  it('reports validation errors through the npm command', () => {
    const result = spawnSync(
      'npm --silent run release-notes:check-discord -- package.json v3.1.1',
      { shell: true, encoding: 'utf8' }
    );
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      'End the post with the release URL for v3.1.1.'
    );
  });
  it('accepts contributor credits and the maintainer-owned release URL', () => {
    expect(check('Welcome Mika!\n\nThanks Ren and Sol.\n\n' + url)).toEqual([]);
  });
  it.each([
    'Thanks to Mika and maintainer tarik.',
    'Contributors\n- @tariknz',
    '## Contributors\n\n- Mika\n\n- @tariknz',
    '## Contributors  \n\n- @tariknz',
    '**Contributors**  \r\n\r\n- @tariknz',
    '**Contributors**\n\n- Mika\n\n- @tariknz',
    '**New**\n- Improved overlays\n**Contributors**\n\n- @tariknz',
    '**New**\n- Improved overlays\n**Contributors:**\n\n- @tariknz',
    '## New\r\n- Improved overlays\r\n## Credits\r\n\r\n- @tariknz',
    'Thanks to Mika and\n@tariknz.',
    'Thanks to Mika and\n**@tariknz**',
    'Thanks to\n**Mika**\n**@tariknz**',
    '**Contributors**\n\n**Tarik**',
    '## Credits\n**Mika**\n\n- @tariknz',
    '**Contributors**\n- Ren\n**Mika Chan**\n- @tariknz',
    '**Contributors**\n**@Mika**\n**@tariknz**',
  ])('rejects self-credit in %s', (credits) => {
    expect(check(credits + '\n\n' + url)).toContain(
      'Omit the maintainer from contributor credits.'
    );
  });
  it.each([
    '**Fixes**',
    '**Performance:**',
    '## Other changes',
    '**Other changes**',
    '**Improvements**',
  ])('ends the credits at %s', (heading) => {
    expect(
      check(
        `**Contributors**\n- Mika\n${heading}\nReported by tarik.\n\n${url}`
      )
    ).toEqual([]);
  });
  it('ends a contributor list at a bold heading after a blank line', () => {
    expect(
      check(
        '**Contributors**\n- Mika\n\n**Other changes**\nReported by tarik.\n\n' +
          url
      )
    ).toEqual([]);
  });
  it('checks the Discord limit and final release link', () => {
    expect(
      check(
        '**Contributors**\n\n- Mika\n\n**Fixes**\n\nReported by tarik.\n\n' +
          url
      )
    ).toEqual([]);
    expect(check('x'.repeat(1999 - url.length) + '\n' + url)).toEqual([]);
    expect(check('x'.repeat(2000 - url.length) + '\n' + url)).toHaveLength(1);
    expect(check('https://example.org/?next=' + url)).toHaveLength(1);
    expect(
      check(
        '## Contributors\n\n- Mika\n\n## Fixes\n\nReported by tarik.\n\n' +
          url +
          '\n'
      )
    ).toEqual([]);
    expect(check(url + '-rc1')).toHaveLength(1);
  });
});
