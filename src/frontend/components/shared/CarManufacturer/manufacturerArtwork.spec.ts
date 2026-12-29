import { expect, it } from 'vitest';
import { images } from './manufacturerArtwork';

const artwork = import.meta.glob<string>(
  '../../../assets/img/manufacturers/*.svg',
  { eager: true, query: '?raw', import: 'default' }
);

it('keeps badges scalable without expensive first-paint effects', () => {
  const parser = new DOMParser();
  const namespace = 'http://www.w3.org/2000/svg';
  // Gradient and mask shaders stalled other overlays when a new make appeared.
  for (const [file, svg] of Object.entries(artwork)) {
    const document = parser.parseFromString(svg, 'image/svg+xml');
    const root = document.documentElement;
    expect(root.namespaceURI, file).toBe(namespace);
    expect(root.localName, file).toBe('svg');
    expect(root.getAttribute('viewBox'), file).toBeTruthy();
    for (const tag of ['image', 'linearGradient', 'radialGradient', 'mask']) {
      expect(
        document.getElementsByTagNameNS(namespace, tag),
        file
      ).toHaveLength(0);
    }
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
