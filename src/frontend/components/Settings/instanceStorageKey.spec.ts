import { describe, expect, it } from 'vitest';
import { instanceStorageKey } from './instanceStorageKey';

describe('instanceStorageKey', () => {
  it('keeps the original key for the default instance', () => {
    expect(
      instanceStorageKey('garagecover-image', 'garagecover', 'garagecover')
    ).toBe('garagecover-image');
  });

  it('gives every other instance a key of its own', () => {
    expect(
      instanceStorageKey('garagecover-image', 'garagecover-b', 'garagecover')
    ).toBe('garagecover-image:garagecover-b');
    expect(instanceStorageKey('trackmap-player-icon', 'map-x', 'map')).not.toBe(
      instanceStorageKey('trackmap-player-icon', 'map-y', 'map')
    );
  });
});
