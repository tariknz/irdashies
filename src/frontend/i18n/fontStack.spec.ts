import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { canvasFontStack, SCRIPT_FALLBACKS } from './fontStack';

it('names a font for the script of the language', () => {
  expect(canvasFontStack('en')).toBe('Lato, sans-serif');
  expect(canvasFontStack('de')).toBe('Lato, sans-serif');
  expect(canvasFontStack('ru')).toBe('Lato, "Noto Sans", sans-serif');
  expect(canvasFontStack('cs')).toBe('Lato, "Noto Sans", sans-serif');
  expect(canvasFontStack('zh-CN', 'Inter')).toBe(
    'Inter, "Microsoft YaHei UI", sans-serif'
  );
});

it('matches theme.css', () => {
  const css = readFileSync('src/frontend/theme.css', 'utf8');
  const rules = [
    ...css.matchAll(
      /:root:lang\(([^)]+)\)\s*\{\s*--font-script-fallback:\s*,\s*'([^']+)';/g
    ),
  ].map(([, languages, font]) => ({ languages: languages.split(', '), font }));
  expect(rules).toEqual(SCRIPT_FALLBACKS);
});
