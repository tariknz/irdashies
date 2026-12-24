import { describe, expect, it } from 'vitest';
import { generatePitRoad } from './generate-pit-road';
import type { TrackDrawing } from '../src/frontend/domain/track/trackDrawing';

const parser = new DOMParser();
const layer = (dashes: string) =>
  parser.parseFromString(
    `<svg xmlns="http://www.w3.org/2000/svg"><g id="Pitroad">${dashes}</g></svg>`,
    'image/svg+xml'
  ).documentElement as unknown as SVGSVGElement;
const dash = (x: number, y = 20) => `<path d="M${x},${y}h30v5h-30z"/>`;
const track: TrackDrawing = {
  active: {
    inside: '',
    outside: '',
    totalLength: 2000,
    trackPathPoints: [
      { x: 0, y: 0 },
      { x: 500, y: 0 },
      { x: 500, y: 500 },
      { x: 0, y: 500 },
      { x: 0, y: 0 },
    ],
  },
  startFinish: { direction: 'anticlockwise', point: { length: 250 } },
};
const dashes = [390, 150, 270, 210, 330].map((x) => dash(x)).join('');

describe('pit-road generation', () => {
  it.each([
    ['anticlockwise', 0.95, 0.08],
    ['clockwise', 0.92, 0.05],
  ] as const)(
    'orders shuffled dashes over the line going %s',
    (direction, entry, exit) => {
      const road = generatePitRoad(
        layer(dashes),
        {
          ...track,
          startFinish: { ...track.startFinish, direction },
        },
        entry,
        exit
      );
      expect(road).toBeDefined();
      if (!road) return;
      expect(road[0].progress).toBeLessThan(entry);
      expect(road.at(-1)?.progress).toBeGreaterThan(1 + exit);
      expect(
        road.every((p, i) => i === 0 || p.progress > road[i - 1].progress)
      ).toBe(true);
      expect(road[0].y).toBe(0);
      expect(road.at(-1)?.y).toBe(0);
      expect(Math.max(...road.map((p) => p.y))).toBeGreaterThan(40);
    }
  );

  it('rejects disconnected lane artwork', () => {
    expect(
      generatePitRoad(
        layer([90, 150, 390, 450].map((x) => dash(x)).join('')),
        track,
        0.93,
        0.11
      )
    ).toBeUndefined();
  });

  it('rejects artwork with transforms the extractor cannot apply', () => {
    const transformed = layer(dashes);
    transformed.querySelector('g')?.setAttribute('transform', 'skewX(30)');
    expect(generatePitRoad(transformed, track, 0.95, 0.08)).toBeUndefined();
  });

  it('infers a route from unlabelled lap progress across start/finish', () => {
    const road = generatePitRoad(layer(dashes), track);
    expect(road?.[0].progress).toBeCloseTo(0.95, 1);
    expect(road?.at(-1)?.progress).toBeGreaterThan(1);
  });

  it('supports compound dash outlines and continuous stroked artwork', () => {
    const compound = layer(
      '<path d="M150 20h30v5h-30Z M210 20h30v5h-30Z M270 20h30v5h-30Z"/>'
    );
    const stroked = layer('<path d="M150 20H300" stroke-dasharray="30 30" />');
    expect(generatePitRoad(compound, track)).toBeDefined();
    expect(generatePitRoad(stroked, track)).toBeDefined();
  });
});
