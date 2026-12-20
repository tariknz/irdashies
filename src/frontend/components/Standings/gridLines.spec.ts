import { describe, expect, it } from 'vitest';
import { getWidgetDefaultConfig } from '@irdashies/types';
import { gridLinesClass } from './gridLines';

describe('gridLinesClass', () => {
  it('draws a line under every row cell when on', () => {
    expect(gridLinesClass(true)).toBe('[&_td]:border-b [&_td]:border-white/10');
  });

  it('adds nothing when off or unset, so existing layouts look the same', () => {
    expect(gridLinesClass(false)).toBe('');
    expect(gridLinesClass(undefined)).toBe('');
  });

  it('is off by default in Standings and Relative', () => {
    expect(getWidgetDefaultConfig('standings').gridLines).toBe(false);
    expect(getWidgetDefaultConfig('relative').gridLines).toBe(false);
  });
});
