import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FONT_OPTIONS,
  getFontOption,
  getMissingFontWeights,
  isFontType,
} from '@irdashies/types';

const themeCss = readFileSync(
  path.resolve(process.cwd(), 'src/frontend/theme.css'),
  'utf8'
);

const googleFontFamilies = new Set(
  [...themeCss.matchAll(/fonts\.googleapis\.com\/css2\?family=([^:&']+)/g)].map(
    ([, family]) => family.replaceAll('+', ' ')
  )
);

const primaryFamily = (family: string) =>
  family.split(',')[0].trim().replace(/^'|'$/g, '');

const fontFamilyFor = (id: string) =>
  new RegExp(
    String.raw`\.overlay-window\.overlay-theme-font-face-${id}\s*\{\s*font-family:\s*([^;]+);`
  )
    .exec(themeCss)?.[1]
    .replace(/\s+/g, ' ');

const withScriptFallback = (family: string) =>
  family.replace(/^('[^']+'),/, '$1 var(--font-script-fallback,),');

describe('overlay fonts', () => {
  it('has unique font ids', () => {
    const ids = FONT_OPTIONS.map((font) => font.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(FONT_OPTIONS.map((font) => [font.id, font.family]))(
    'gives %s a theme class with the registered font and script fallback',
    (id, family) => {
      expect(fontFamilyFor(id)).toBe(withScriptFallback(family));
    }
  );

  it.each(FONT_OPTIONS.map((font) => [font.id, primaryFamily(font.family)]))(
    'loads %s (%s) from Google Fonts',
    (_id, family) => {
      expect(googleFontFamilies).toContain(family);
    }
  );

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
