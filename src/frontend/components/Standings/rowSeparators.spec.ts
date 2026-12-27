import { describe, expect, it } from 'vitest';
import { getWidgetDefaultConfig } from '@irdashies/types';
import { rowSeparatorsClass } from './rowSeparators';

describe('rowSeparatorsClass', () => {
  it('draws a line under every row cell when on', () => {
    expect(rowSeparatorsClass(true)).toBe(
      '[&_td]:shadow-[inset_0_-1px_0_rgb(255_255_255/0.1)]'
    );
  });

  it('draws the line without a border, so rows keep their height', () => {
    expect(rowSeparatorsClass(true)).not.toMatch(/border/);
  });

  it('adds nothing when off or unset, so existing layouts look the same', () => {
    expect(rowSeparatorsClass(false)).toBe('');
    expect(rowSeparatorsClass(undefined)).toBe('');
  });

  it('is off by default in Standings and Relative', () => {
    expect(getWidgetDefaultConfig('standings').rowSeparators).toBe(false);
    expect(getWidgetDefaultConfig('relative').rowSeparators).toBe(false);
  });
});
