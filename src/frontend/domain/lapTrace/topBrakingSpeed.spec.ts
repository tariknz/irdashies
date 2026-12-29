import { describe, expect, it } from 'vitest';
import { deriveEvents } from '@irdashies/utils/lapTrace/pedalEvents';
import { makeSyntheticLapTrace } from './syntheticLap';
import { compareTopBrakingSpeed, topBrakingSpeedMs } from './topBrakingSpeed';

const TRACK_M = 4000;

/** A lap at these speeds, linear in between. */
const lapAt = (points: [distanceM: number, speedMs: number][]) => {
  const { samples } = makeSyntheticLapTrace({ trackLengthM: TRACK_M });
  for (let i = 0; i < samples.length; i += 1) {
    const d = samples.distanceM[i];
    const next = points.findIndex(([at]) => at > d);
    const [d1, v1] = points[next === -1 ? points.length - 1 : next];
    const [d0, v0] =
      points[Math.max(0, (next === -1 ? points.length : next) - 1)];
    samples.speed[i] = d1 === d0 ? v1 : v0 + ((d - d0) / (d1 - d0)) * (v1 - v0);
  }
  return samples;
};

describe('topBrakingSpeedMs', () => {
  it('is the speed at the brake point of a car still accelerating there', () => {
    const samples = lapAt([
      [0, 40],
      [1000, 60],
      [1100, 30],
    ]);
    expect(topBrakingSpeedMs(samples, 1000, null)).toBeCloseTo(60);
  });

  it('counts the speed before a lift', () => {
    const samples = lapAt([
      [0, 40],
      [950, 60],
      [1000, 56],
      [1100, 30],
    ]);
    expect(topBrakingSpeedMs(samples, 1000, null)).toBeCloseTo(60);
  });

  it('counts the speed before the first of two brake applications', () => {
    // Braked at 950, eased off, and braked again at 985.
    const samples = lapAt([
      [0, 40],
      [950, 60],
      [980, 50],
      [985, 50],
      [1100, 30],
    ]);
    expect(topBrakingSpeedMs(samples, 985, null)).toBeCloseTo(60);
  });

  it('looks no further back than 100 m', () => {
    const samples = lapAt([
      [0, 70],
      [890, 70],
      [900, 50],
      [1000, 50],
      [1100, 30],
    ]);
    expect(topBrakingSpeedMs(samples, 1001, null)).toBeCloseTo(50);
  });

  it('leaves out the approach to the corner before', () => {
    // Slowest at 950 in the first of two esses, then 45 m/s before the second.
    const samples = lapAt([
      [0, 60],
      [910, 60],
      [950, 40],
      [1000, 45],
      [1050, 30],
    ]);
    const before = { startM: 850, endM: 980 };
    expect(topBrakingSpeedMs(samples, 1000, null)).toBeCloseTo(60);
    expect(topBrakingSpeedMs(samples, 1000, before)).toBeCloseTo(45);
    // Its end can lie past this corner's braking.
    expect(
      topBrakingSpeedMs(samples, 1000, { startM: 850, endM: 1040 })
    ).toBeCloseTo(45);
  });

  it('ignores the last corner of the lap for braking after the line', () => {
    const samples = lapAt([
      [0, 58],
      [40, 60],
      [100, 30],
    ]);
    expect(
      topBrakingSpeedMs(samples, 40, { startM: 3700, endM: 3900 })
    ).toBeCloseTo(60);
  });

  it('gives nothing when the lap starts inside the stretch', () => {
    const joinedAt = (startM: number, speeds: [number, number][]) => {
      const samples = lapAt(speeds);
      return {
        ...samples,
        length: samples.length - startM,
        distanceM: samples.distanceM.subarray(startM),
        speed: samples.speed.subarray(startM),
      };
    };
    const straight: [number, number][] = [
      [0, 50],
      [900, 60],
      [999, 58],
      [1050, 30],
    ];
    expect(topBrakingSpeedMs(joinedAt(970, straight), 999, null)).toBeNull();
    expect(topBrakingSpeedMs(joinedAt(890, straight), 999, null)).toBeCloseTo(
      60
    );
    // Joined inside the corner before, already past its slowest point.
    const before = { startM: 850, endM: 980 };
    const esses: [number, number][] = [
      [0, 60],
      [920, 40],
      [1000, 45],
      [1050, 30],
    ];
    expect(topBrakingSpeedMs(joinedAt(940, esses), 1000, before)).toBeNull();
    // Joined before that point, everything needed is there.
    expect(topBrakingSpeedMs(joinedAt(910, esses), 1000, before)).toBeCloseTo(
      45
    );
  });

  it('starts between two samples where the corner before ends still slowing', () => {
    const samples = lapAt([[0, 50]]);
    const distances = [0, 5, 10, 15, 20, 25, 30];
    const speeds = [50, 49.5, 49, 48.5, 48, 48.5, 49];
    distances.forEach((d, i) => {
      samples.distanceM[i] = d;
      samples.speed[i] = speeds[i];
    });
    expect(
      topBrakingSpeedMs({ ...samples, length: distances.length }, 25, {
        startM: 0,
        endM: 12.5,
      })
    ).toBeCloseTo(48.75);
  });

  it('gives nothing for a stretch the lap does not have', () => {
    const samples = lapAt([[0, 50]]);
    expect(
      topBrakingSpeedMs({ ...samples, length: 500 }, 900, null)
    ).toBeNull();
    // A tow: from 920 m to 990 m between two samples.
    const gap = lapAt([[0, 50]]);
    for (let i = 921; i < gap.length; i += 1) gap.distanceM[i] += 69;
    expect(topBrakingSpeedMs(gap, 1000, null)).toBeNull();
  });
});

describe('compareTopBrakingSpeed', () => {
  const lapOf = (topSpeedMs: number) => {
    const { samples } = makeSyntheticLapTrace({
      trackLengthM: TRACK_M,
      cornerApexesM: [1000],
      apexSpeedsMs: [30],
      topSpeedMs,
    });
    return { samples, brakeM: deriveEvents(samples).brakeOnM[0] };
  };

  it('measures each lap before its own brake point', () => {
    const driver = lapOf(62);
    const reference = lapOf(60);
    expect(driver.brakeM).toBeLessThan(reference.brakeM);
    const compare = (driverBrakeM: number | null) =>
      compareTopBrakingSpeed({
        driverSamples: driver.samples,
        referenceSamples: reference.samples,
        driverBrakeM,
        referenceBrakeM: reference.brakeM,
        previousCorner: null,
      });
    expect(compare(driver.brakeM)).toBeCloseTo(2, 1);
    expect(compare(null)).toBeNull();
  });
});
