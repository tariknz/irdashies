import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FONT_OPTIONS,
  getFontOption,
  getMissingFontWeights,
  isFontType,
} from '@irdashies/types';

const frontendDir = path.resolve(process.cwd(), 'src/frontend');
const themeCss = readFileSync(path.join(frontendDir, 'theme.css'), 'utf8');
const bundledFontsCss = readFileSync(
  path.join(frontendDir, 'fonts.css'),
  'utf8'
);

const googleFontFamilies = new Set(
  [...themeCss.matchAll(/fonts\.googleapis\.com\/css2\?family=([^:&']+)/g)].map(
    ([, family]) => family.replaceAll('+', ' ')
  )
);
const bundledFontFamilies = new Set(
  [...bundledFontsCss.matchAll(/font-family:\s*'([^']+)'/g)].map(
    ([, family]) => family
  )
);
const bundledFontFiles = [...bundledFontsCss.matchAll(/url\('([^']+)'\)/g)].map(
  ([, file]) => file
);

const primaryFamily = (family: string) =>
  family.split(',')[0].trim().replace(/^'|'$/g, '');

const fontFamilyFor = (id: string) =>
  new RegExp(
    String.raw`\.overlay-window\.overlay-theme-font-face-${id}\s*\{\s*font-family:\s*([^;]+);`
  ).exec(themeCss)?.[1];

describe('overlay fonts', () => {
  it('has unique font ids', () => {
    const ids = FONT_OPTIONS.map((font) => font.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(FONT_OPTIONS.map((font) => [font.id, font.family]))(
    'gives %s a theme class with the registered font family',
    (id, family) => {
      expect(fontFamilyFor(id)).toBe(family);
    }
  );

  it.each(FONT_OPTIONS.map((font) => [font.id, primaryFamily(font.family)]))(
    'loads %s (%s) from Google Fonts or the bundled font files',
    (_id, family) => {
      expect(
        googleFontFamilies.has(family) || bundledFontFamilies.has(family)
      ).toBe(true);
    }
  );

  it('ships every bundled font file it declares', () => {
    expect(bundledFontFiles.length).toBeGreaterThan(0);
    const missing = bundledFontFiles.filter(
      (file) => !existsSync(path.join(frontendDir, file))
    );
    expect(missing).toEqual([]);
  });

  it('recognises registered fonts only', () => {
    expect(isFontType('teko')).toBe(true);
    expect(isFontType('comic-sans')).toBe(false);
    expect(isFontType(undefined)).toBe(false);
  });

  it('falls back to Lato for an unknown font', () => {
    expect(getFontOption('comic-sans').id).toBe('lato');
    expect(getFontOption(undefined).id).toBe('lato');
  });

  it('lists the weights a font does not ship', () => {
    expect(getMissingFontWeights('lato')).toEqual(['medium', 'semibold']);
    expect(getMissingFontWeights('inter')).toEqual([]);
  });
});
