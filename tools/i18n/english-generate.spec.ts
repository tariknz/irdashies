// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { optionValueKey, simValueKey } from '../../src/locales/valueKey';
import type { WidgetManifest } from '../../src/types';
import { WIDGET_MANIFESTS } from '../../src/types/widgets';
import {
  isGeneratedKey,
  readCatalogues,
  type Catalogues,
} from './english-catalogue';
import {
  defaultLimit,
  generatedText,
  mergeGenerated,
  mergeLimits,
  readLimits,
} from './english-generate';

const root = process.cwd();
const catalogues = readCatalogues(root);
const outdated = 'run `npm run i18n:english`';

describe('English files', () => {
  it('hold the current text of the widget manifests', () => {
    const generated = generatedText(WIDGET_MANIFESTS);
    const written: Catalogues = Object.fromEntries(
      Object.entries(catalogues)
        .filter(([namespace]) => namespace in generated)
        .map(([namespace, catalogue]) => [
          namespace,
          Object.fromEntries(
            Object.entries(catalogue).filter(([key]) =>
              isGeneratedKey(namespace, key)
            )
          ),
        ])
    );
    expect(written, outdated).toEqual(generated);
  });

  it('exist for each widget and for nothing else', () => {
    expect(Object.keys(catalogues).sort()).toEqual(
      [
        'common',
        'main',
        'settings',
        'site',
        ...WIDGET_MANIFESTS.map(({ id }) => `widgets/${id}`),
      ].sort()
    );
  });

  it('list their keys in order', () => {
    for (const [namespace, catalogue] of Object.entries(catalogues))
      expect(Object.keys(catalogue), `${namespace}: ${outdated}`).toEqual(
        Object.keys(catalogue).sort()
      );
  });

  it('use valid keys, plural pairs and tags', () => {
    const problems: string[] = [];
    for (const [namespace, catalogue] of Object.entries(catalogues))
      for (const [key, text] of Object.entries(catalogue)) {
        const name = `${namespace}:${key}`;
        const [, base, plural] = /^(.*?)(?:_(one|other))?$/.exec(key) ?? [];
        if (!/^[A-Za-z0-9.-]+$/.test(base)) problems.push(`${name}: bad key`);
        if (
          plural &&
          !(`${base}_one` in catalogue && `${base}_other` in catalogue)
        )
          problems.push(`${name}: needs both _one and _other`);
        if (!plural && text.includes('{{count}}'))
          problems.push(`${name}: count is for plurals`);
        const tags = [...text.matchAll(/<(\d+)\/?>/g)].map(([, tag]) => +tag);
        if (tags.some((tag, index) => tag !== index + 1))
          problems.push(`${name}: tags must count up from 1`);
        for (const [, tag] of text.matchAll(/<(\d+)>/g))
          if (!text.includes(`</${tag}>`))
            problems.push(`${name}: tag ${tag} is not closed`);
      }
    expect(problems).toEqual([]);
  });

  it('have a limit for exactly every .short key, with room for English', () => {
    const limits = readLimits(root);
    expect(Object.entries(limits), outdated).toEqual(
      Object.entries(mergeLimits(catalogues, limits)).sort(([a], [b]) =>
        a < b ? -1 : 1
      )
    );
    const tooLong = Object.entries(limits).filter(([name, limit]) => {
      const [namespace, key] = name.split(':');
      return catalogues[namespace][key].length > limit;
    });
    expect(tooLong).toEqual([]);
  });
});

describe('generator', () => {
  const manifest = {
    id: 'example',
    name: 'Example Widget',
    menuLabel: 'Example',
    category: 'Car & Controls',
    properties: {
      'speed.unit': {
        label: 'Unit',
        description: 'Unit to show.',
        type: 'enum',
        options: [
          { value: 'km/h', label: 'km/h' },
          { value: 'auto', label: 'Auto' },
        ],
      },
    },
  } as unknown as WidgetManifest;

  it('writes labels, descriptions, options, names and categories', () => {
    expect(generatedText([manifest])).toEqual({
      settings: {
        'widget.example.name': 'Example Widget',
        'widget.example.menuLabel': 'Example',
        'category.carControls': 'Car & Controls',
      },
      'widgets/example': {
        'manifest.speed.unit.label': 'Unit',
        'manifest.speed.unit.description': 'Unit to show.',
        'manifest.speed.unit.options.km-x2f-h.label': 'km/h',
        'manifest.speed.unit.options.auto.label': 'Auto',
      },
    });
  });

  it('keeps hand-written keys and drops generated ones that are gone', () => {
    expect(
      mergeGenerated(
        'widgets/example',
        { title: 'Title', 'manifest.gone.label': 'Gone' },
        { 'manifest.new.label': 'New' }
      )
    ).toEqual({ title: 'Title', 'manifest.new.label': 'New' });
  });

  it('keeps limits set by hand and drops those without a key', () => {
    expect(
      mergeLimits(
        { common: { 'a.short': 'LAPS', 'b.short': 'BEST', c: 'Text' } },
        { 'common:a.short': 9, 'common:gone.short': 3 }
      )
    ).toEqual({ 'common:a.short': 9, 'common:b.short': 6 });
  });

  it('gives a translation some room, but not a single letter', () => {
    expect(defaultLimit('N')).toBe(1);
    expect(defaultLimit('LAPS')).toBe(6);
    expect(defaultLimit('PIT WINDOW')).toBe(14);
    expect(defaultLimit('{{time}}h')).toBe(11);
  });
});

describe('value keys', () => {
  it('escapes characters a key cannot hold, without collisions', () => {
    expect(optionValueKey('best-lap')).toBe('best-lap');
    expect(optionValueKey('km/h')).toBe('km-x2f-h');
    expect(optionValueKey('a_b')).toBe('a-x5f-b');
    expect(optionValueKey('a b')).not.toBe(optionValueKey('a_b'));
  });

  it('turns the words of the simulator into a key', () => {
    expect(simValueKey('Lone Qualify')).toBe('loneQualify');
    expect(simValueKey('moderately low usage')).toBe('moderatelyLowUsage');
  });
});
