import { describe, expect, it } from 'vitest';
import { TrackLocation } from '@irdashies/types';
import atlanta from '@irdashies/domain/track/tracks/by-id/127.json';
import { positionOnPitRoad } from './trackDrawingUtils';
import { progressToTrackPoint } from './useProgressAnimation';

const { ApproachingPits, InPitStall, OnTrack } = TrackLocation;

const position = (progress: number, pit: boolean, surface: TrackLocation) => {
  const point = { x: 0, y: 0 };
  const routed = positionOnPitRoad(
    atlanta.pitRoad,
    progress,
    pit,
    surface,
    point
  );
  if (!routed) {
    progressToTrackPoint(
      progress,
      atlanta.active.trackPathPoints,
      atlanta.active.totalLength,
      atlanta.startFinish.point.length,
      'clockwise',
      point
    );
  }
  return { ...point, routed };
};

describe('Road Atlanta Full Course pit road', () => {
  // Player transitions in fuel-test.irdt and fuel-test2.irdt. The surface
  // changes at the fork and merge, the speed-limit flag changes further in.
  it.each([
    [0.934274, 0.934458],
    [0.932876, 0.933025],
    [0.1047, 0.104854],
    [0.104826, 0.104982],
  ])('joins the circuit continuously at %f', (from, to) => {
    const entering = from > 0.9;
    const a = position(from, false, entering ? OnTrack : ApproachingPits);
    const b = position(to, false, entering ? ApproachingPits : OnTrack);
    expect(a.routed).toBe(!entering);
    expect(b.routed).toBe(entering);
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(2);
  });

  it('moves forward through the lap wrap and keeps stopped cars clear of passing traffic', () => {
    const samples = [
      position(0.957481, true, ApproachingPits),
      position(0.99999, true, ApproachingPits),
      position(0.000027, true, ApproachingPits),
      position(0.053599, true, InPitStall),
      position(0.088277, false, ApproachingPits),
    ];
    expect(samples.every((p) => p.routed)).toBe(true);
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i].y).toBeGreaterThan(samples[i - 1].y);
    }
    expect(samples[2].y - samples[1].y).toBeLessThan(1);
    const passing = position(0.053599, false, OnTrack);
    expect(passing.routed).toBe(false);
    expect(passing.x - samples[3].x).toBeGreaterThan(80);
    expect(position(0.053599, true, InPitStall)).toEqual(samples[3]);
  });

  it('uses the pit flag alone when available and ignores stale flags after a seek', () => {
    expect(position(0.031275, true, OnTrack).routed).toBe(true);
    expect(position(0.5, true, ApproachingPits).routed).toBe(false);
    expect(position(0.031275, false, OnTrack).routed).toBe(false);
  });
});
