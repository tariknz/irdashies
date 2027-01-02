import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSessionTrackData } from '@irdashies/utils/trackData';
import { mapLovelyToTrackData } from '@irdashies/utils/lovelyTrackData';
import { keptCornerSections } from '../lapTrace/trackCorners';
import { MAX_CORNER_LAP_FRACTION } from '../lapTrace/cornerComparison';
import { stadiumMap } from './stadiumMapFixture';
import { bendSections, trackBends } from './trackBends';
import type { TrackDrawing } from './trackDrawing';
import type { TrackPathData } from './trackGeometry';
import { getTrackPathData } from './trackPaths';
import { isBrokenTrack } from './tracks/brokenTracks';
import { closeLmuTrackLoop } from './useSessionTrackDrawing';

/** Metres of road, then how far it turns over them, in degrees. */
type Piece = [lengthM: number, turnDeg?: number];

/** A path through the pieces, a metre at a time. It need not close. */
const pathOf = (...pieces: Piece[]): [TrackPathData, number] => {
  let x = 0;
  let y = 0;
  let heading = 0;
  const trackPathPoints = [{ x, y }];
  for (const [lengthM, turnDeg = 0] of pieces) {
    for (let i = 0; i < lengthM; i += 1) {
      heading += (turnDeg * Math.PI) / 180 / lengthM;
      x += Math.cos(heading);
      y += Math.sin(heading);
      trackPathPoints.push({ x, y });
    }
  }
  const totalLength = trackPathPoints.length - 1;
  return [
    {
      trackPathPoints,
      totalLength,
      startFinishLength: 0,
      direction: 'anticlockwise',
    },
    totalLength,
  ];
};

/** Four square corners, each of `cornerM`, closing the loop. */
const square = (cornerM = 100, sideM = 900): Piece[] => [
  [sideM / 2],
  [cornerM, 90],
  [sideM],
  [cornerM, 90],
  [sideM],
  [cornerM, 90],
  [sideM],
  [cornerM, 90],
  [sideM / 2],
];

const byId = join(__dirname, 'tracks/by-id');
const drawingOf = (trackId: number): TrackDrawing =>
  JSON.parse(readFileSync(join(byId, `${trackId}.json`), 'utf8'));

describe('trackBends', () => {
  it('finds each corner with some road before and after it', () => {
    const bends = trackBends(...pathOf(...square()));
    expect(bends).toHaveLength(4);
    bends.forEach(({ startM, endM }, i) => {
      // The road turns from 450 to 550 m, then every kilometre.
      expect(startM - i * 1000).toBeGreaterThan(400);
      expect(startM - i * 1000).toBeLessThan(430);
      expect(endM - i * 1000).toBeGreaterThan(570);
      expect(endM - i * 1000).toBeLessThan(600);
    });
  });

  it('gives the same bends whichever way the drawing runs', () => {
    const [path, lengthM] = pathOf(...square());
    const reversed: TrackPathData = { ...path, direction: 'clockwise' };
    const bends = trackBends(path, lengthM);
    trackBends(reversed, lengthM).forEach(({ startM, endM }, i) => {
      expect(Math.abs(startM - bends[i].startM)).toBeLessThan(10);
      expect(Math.abs(endM - bends[i].endM)).toBeLessThan(10);
    });
  });

  it('leaves out a kink and a wide curve', () => {
    const [path, lengthM] = pathOf(
      ...square(),
      [300],
      [40, 10],
      [300],
      [400, 40],
      [300]
    );
    expect(
      trackBends(path, lengthM).filter(
        ({ startM }) => startM > 4100 && startM < 5000
      )
    ).toEqual([]);
  });

  it('makes two corners of a chicane, and one of two quick right-handers', () => {
    const corners = (second: number, gapM: number) => {
      const [path, lengthM] = pathOf(
        [600],
        [60, 60],
        [gapM],
        [60, second],
        [600]
      );
      return trackBends(path, lengthM).filter(
        ({ startM, endM }) => endM > 610 && startM < 700 + gapM
      );
    };
    const chicane = corners(-60, 10);
    expect(chicane).toHaveLength(2);
    // The margins meet between them.
    expect(chicane[0].endM).toBeCloseTo(chicane[1].startM);
    expect(corners(60, 10)).toHaveLength(1);
    expect(corners(60, 200)).toHaveLength(2);
  });

  it('cuts a corner at the start line and keeps its longer part', () => {
    const [path, lengthM] = pathOf(...square());
    // The line 30 m into the first corner, then 30 m before its end.
    const early = trackBends({ ...path, startFinishLength: 480 }, lengthM);
    expect(early[0].startM).toBe(5);
    expect(early[0].endM).toBeGreaterThan(80);
    const late = trackBends({ ...path, startFinishLength: 520 }, lengthM);
    expect(late).toHaveLength(4);
    expect(late[3].endM).toBe(lengthM);
    expect(lengthM - late[3].startM).toBeGreaterThan(80);
  });

  it('splits a bend too long to compare', () => {
    const [path, lengthM] = pathOf([800, 360]);
    const bends = trackBends(path, lengthM);
    expect(bends.length).toBeGreaterThan(1);
    for (const { startM, endM } of bends) {
      expect(endM - startM).toBeLessThan(lengthM * MAX_CORNER_LAP_FRACTION);
    }
  });

  it('covers both ends of a short oval that is one bend, wherever its line is', () => {
    const [path, lengthM] = pathOf([30], [240, 180], [30], [240, 180]);
    for (let lineM = 0; lineM < lengthM; lineM += 9) {
      const bends = trackBends({ ...path, startFinishLength: lineM }, lengthM);
      expect(bends.length).toBeGreaterThan(1);
      expect(bends[0].startM).toBeLessThan(30);
      expect(lengthM - bends[bends.length - 1].endM).toBeLessThan(30);
      bends.slice(1).forEach(({ startM }, i) => {
        expect(startM - bends[i].endM).toBeLessThan(30);
      });
    }
  });

  it('ends a corner on the line when it stops just before it', () => {
    const [path, lengthM] = pathOf(...square());
    let atLine = 0;
    // The first corner ends at about 590 m.
    for (let lineM = 560; lineM < 620; lineM += 1) {
      const bends = trackBends({ ...path, startFinishLength: lineM }, lengthM);
      const [section] = bendSections(bends.slice(-1), lengthM);
      if (section.end_pct === 1) atLine += 1;
      else expect(section.end_pct * lengthM).toBeLessThanOrEqual(lengthM - 5);
    }
    expect(atLine).toBeGreaterThan(5);
  });

  it('reads a map from an LMU session', () => {
    const lmu = getTrackPathData(1, closeLmuTrackLoop(stadiumMap(4000)));
    const bends = lmu ? trackBends(lmu, 4000) : [];
    // Its half circles run from 750 to 1250 m and from 2750 to 3250 m.
    expect(bends).toHaveLength(2);
    bends.forEach(({ startM, endM }, i) => {
      expect(Math.abs(startM - i * 2000 - 720)).toBeLessThan(20);
      expect(Math.abs(endM - i * 2000 - 1280)).toBeLessThan(20);
    });
  });

  it('numbers them in lap order', () => {
    const sections = bendSections(
      [
        { startM: 100, endM: 300 },
        { startM: 500, endM: 600 },
      ],
      1000
    );
    expect(sections.map(({ name }) => name)).toEqual(['T1', 'T2']);
    expect(sections[0]).toMatchObject({ start_pct: 0.1, end_pct: 0.3 });
  });

  it("finds Okayama's known corners", () => {
    const track = loadSessionTrackData('okayama full');
    if (!track?.length) throw new Error('no Okayama data');
    const lengthM = track.length;
    const path = getTrackPathData(166, drawingOf(166));
    const bends = path ? trackBends(path, lengthM) : [];
    const known = keptCornerSections(mapLovelyToTrackData(track).sections);
    const found = known.filter(({ start_pct, end_pct }) =>
      bends.some(
        ({ startM, endM }) =>
          startM < end_pct * lengthM && endM > start_pct * lengthM
      )
    );
    expect(known.length).toBeGreaterThan(8);
    expect(found).toHaveLength(known.length);
  });

  it('gives usable corners for every bundled map', () => {
    const lengthM = 4000;
    let maps = 0;
    for (const file of readdirSync(byId)) {
      const trackId = Number(file.replace('.json', ''));
      if (isBrokenTrack(trackId)) continue;
      const path = getTrackPathData(trackId, drawingOf(trackId));
      if (!path) continue;
      maps += 1;
      let previousEndM = 0;
      for (const { startM, endM } of trackBends(path, lengthM)) {
        expect(startM).toBeGreaterThanOrEqual(previousEndM - 0.001);
        expect(endM).toBeGreaterThan(startM);
        expect(endM).toBeLessThanOrEqual(lengthM);
        expect(endM - startM).toBeLessThan(lengthM * MAX_CORNER_LAP_FRACTION);
        previousEndM = endM;
      }
    }
    expect(maps).toBeGreaterThan(400);
  }, 60_000);
});
