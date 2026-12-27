import { expect, it } from 'vitest';
import { images } from './manufacturerArtwork';

it('bundles matching colour and monochrome artwork for both simulators', () => {
  for (const name of ['ford', 'lmu-ferrari', 'lmu-mclaren', 'duqueine']) {
    expect(images.has(name + '.svg')).toBe(true);
  }
  for (const key of images.keys()) {
    const name = key.replace(/(-mono)?\.svg$/, '');
    expect(images.has(name + '.svg'), key).toBe(true);
    expect(images.has(name + '-mono.svg'), key).toBe(true);
  }
});
