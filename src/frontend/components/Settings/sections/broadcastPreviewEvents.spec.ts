import { describe, expect, it } from 'vitest';
import { previewEvent } from './broadcastPreviewEvents';

describe('previewEvent', () => {
  it('cycles kinds and cars, skipping disabled kinds', () => {
    const enabled = { offTrack: false, yellow: false };
    expect(previewEvent(0, [5, 6], enabled)).toMatchObject({
      kind: 'crash',
      carIdx: 5,
    });
    expect(previewEvent(1, [5, 6], enabled)).toMatchObject({
      kind: 'fastestLap',
      carIdx: 6,
      detail: '1:47.382',
    });
  });

  it('gives field-wide flags no car', () => {
    const only = (kind: string) =>
      Object.fromEntries(
        [
          'crash',
          'offTrack',
          'slowdown',
          'blackFlag',
          'yellow',
          'caution',
          'fastestLap',
          'pitStop',
          'meatball',
          'disqualified',
          'finalLap',
          'checkered',
        ].map((k) => [k, k === kind])
      );
    expect(previewEvent(0, [1], only('caution'))?.carIdx).toBe(undefined);
    expect(previewEvent(0, [1], only('finalLap'))?.carIdx).toBe(undefined);
    expect(previewEvent(0, [1], only('checkered'))?.carIdx).toBe(1);
  });

  it('returns nothing when every kind is off', () => {
    const off = {
      crash: false,
      offTrack: false,
      slowdown: false,
      blackFlag: false,
      yellow: false,
      caution: false,
      fastestLap: false,
      pitStop: false,
      meatball: false,
      disqualified: false,
      finalLap: false,
      checkered: false,
    };
    expect(previewEvent(0, [1], off)).toBe(undefined);
  });
});
