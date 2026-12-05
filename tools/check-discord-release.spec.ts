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
  it.each(['Thanks to Mika and maintainer tarik.', 'Contributors\n- @tariknz'])(
    'rejects self-credit in %s',
    (credits) => {
      expect(check(credits + '\n\n' + url)).toContain(
        'Omit the maintainer from contributor credits.'
      );
    }
  );
  it('checks the Discord limit and final release link', () => {
    expect(check('x'.repeat(2000 - url.length) + url)).toEqual([]);
    expect(check('x'.repeat(2001 - url.length) + url)).toHaveLength(1);
    expect(check(url + '-rc1')).toHaveLength(1);
  });
});
