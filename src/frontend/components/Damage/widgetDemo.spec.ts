import { describe, expect, it } from 'vitest';
import { getDemoDamage } from './widgetDemo';

describe('getDemoDamage', () => {
  it('animates demo damage beyond repair timers', () => {
    const a = getDemoDamage(0);
    const b = getDemoDamage(7);
    expect(a.dentSeverity).not.toEqual(b.dentSeverity);
    expect(a.suspensionDamage).not.toEqual(b.suspensionDamage);
    expect(a.aeroDamage).not.toBe(b.aeroDamage);
  });
});
