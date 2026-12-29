import { expect, it } from 'vitest';
import { images } from './manufacturerArtwork';

const artwork = import.meta.glob<string>(
  '../../../assets/img/manufacturers/*.svg',
  { eager: true, query: '?raw', import: 'default' }
);

it('keeps badges scalable without expensive first-paint effects', () => {
  // Gradient and mask shaders stalled other overlays when a new make appeared.
  for (const [file, svg] of Object.entries(artwork)) {
    expect(svg, file).toMatch(/<svg\b[^>]*\bviewBox=/);
    expect(svg, file).not.toMatch(
      /<(image|linearGradient|radialGradient|mask)\b/i
    );
  }
});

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
