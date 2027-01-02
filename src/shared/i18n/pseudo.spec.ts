import { expect, it } from 'vitest';
import { pseudoCatalogue, pseudoText } from './pseudo';

it('accents the text and makes it about 40% longer', () => {
  const text = 'Show only when the car is on track';
  const pseudo = pseudoText(text);
  expect(pseudo).toMatch(/^\[Šĥöŵ öñļý .* one two \w+.*\]$/);
  expect(pseudo.length / text.length).toBeGreaterThan(1.3);
  expect(pseudo.length / text.length).toBeLessThan(1.5);
  expect(pseudoText('Lap')).toBe('[Ļåþ]');
});

it('leaves placeholders and tags alone', () => {
  expect(pseudoText('Gap to {{driver}}', false)).toBe('Ĝåþ ţö {{driver}}');
  expect(pseudoText('Read <link>this</link> or <1>that</1>', false)).toBe(
    'Ŕéåð <link>ţĥîš</link> öŕ <1>ţĥåţ</1>'
  );
});

it('does not lengthen texts that have a length limit', () => {
  expect(
    pseudoCatalogue({ 'last.short': 'Last', 'laps.short_one': 'lap' })
  ).toEqual({ 'last.short': 'Ļåšţ', 'laps.short_one': 'ļåþ' });
});
