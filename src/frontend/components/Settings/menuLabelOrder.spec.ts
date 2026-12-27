import { describe, expect, it } from 'vitest';
import { compareMenuLabels } from './menuLabelOrder';

describe('menu label order', () => {
  it('sorts numbers naturally and ignores case', () => {
    expect(
      ['Lap Timer 10', 'radar', 'Lap Timer 2', 'Input'].sort(compareMenuLabels)
    ).toEqual(['Input', 'Lap Timer 2', 'Lap Timer 10', 'radar']);
  });

  it('follows the language: Ä is next to A in German, after Z in Swedish', () => {
    const labels = ['Zeit', 'Äpfel', 'Boxen'];
    const sorted = (language: string) =>
      [...labels].sort((a, b) => compareMenuLabels(a, b, language));
    expect(sorted('de')).toEqual(['Äpfel', 'Boxen', 'Zeit']);
    expect(sorted('sv')).toEqual(['Boxen', 'Zeit', 'Äpfel']);
  });
});
