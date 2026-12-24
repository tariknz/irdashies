// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { decodeEntities, extractVisibleText } from './english-extract';

const shown = (source: string) =>
  extractVisibleText('src/Example.tsx', source).flatMap(({ shown }) => shown);

describe('extractVisibleText', () => {
  it('reads text, titles and labels', () => {
    expect(
      shown(
        `const A = () => <p title="Fuel left" className="flex gap-2">No laps yet</p>;`
      ).sort()
    ).toEqual(['Fuel left', 'No laps yet']);
  });

  it('puts a sentence split by values back together', () => {
    expect(shown('const A = () => <p>Lap {lap} of {total}</p>;')).toEqual([
      'Lap {{lap}} of {{total}}',
    ]);
    expect(shown("setError('Lap ' + lap + ' is missing');")).toEqual([
      'Lap {{lap}} is missing',
    ]);
    expect(shown('setError(`Lap ${lap} is missing`);')).toEqual([
      'Lap {{lap}} is missing',
    ]);
  });

  it('numbers inline markup', () => {
    expect(
      shown('const A = () => <p>Press <kbd>Esc</kbd> to <b>stop</b></p>;')
    ).toContain('Press <1>Esc</1> to <2>stop</2>');
  });

  it('gives one text for each side of a ternary', () => {
    expect(
      shown("const A = () => <p>{open ? 'Hide' : 'Show'} the panel</p>;").sort()
    ).toEqual(['Hide the panel', 'Show the panel']);
  });

  it('leaves out class names, logs and imports', () => {
    expect(
      shown(
        `import x from './Some Module';
        logger.info('Started the bridge');
        const A = () => <p className={cn('Text Large', x)} />;`
      )
    ).toEqual([]);
  });
});

describe('decodeEntities', () => {
  it('reads named and numbered entities', () => {
    expect(decodeEntities('Don&apos;t &amp; &#8594; &#x2192;')).toBe(
      "Don't & → →"
    );
  });
});
