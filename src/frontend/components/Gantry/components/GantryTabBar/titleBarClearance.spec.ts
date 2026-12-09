import { describe, expect, it } from 'vitest';
import { titleBarClearance } from './titleBarClearance';

describe('titleBarClearance', () => {
  it('keeps the native controls clear in window pixels at full scale', () => {
    expect(titleBarClearance(1)).toEqual({
      minHeight: 'max(3rem, 48px)',
      paddingLeft: 'calc(env(titlebar-area-x, 0px) / 1 + 1rem)',
      paddingRight:
        'calc((100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw)) / 1 + 1rem)',
    });
  });

  it('undoes the widget scale so the clearance stays the same on screen', () => {
    const half = titleBarClearance(0.5);
    expect(half.minHeight).toBe('max(3rem, 96px)');
    expect(half.paddingLeft).toBe(
      'calc(env(titlebar-area-x, 0px) / 0.5 + 1rem)'
    );
    expect(half.paddingRight).toContain('/ 0.5 + 1rem');

    const double = titleBarClearance(2);
    expect(double.minHeight).toBe('max(3rem, 24px)');
    expect(double.paddingRight).toContain('/ 2 + 1rem');
  });
});
