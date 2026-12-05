import { describe, expect, it } from 'vitest';
import {
  dropBrakeNoise,
  interpolateHeldRuns,
  removeShiftThrottleSpikes,
} from './remoteCarInputs';

const values = (...items: number[]) => Float32Array.from(items);
const rounded = (array: Float32Array) =>
  Array.from(array, (value) => Math.round(value * 1000) / 1000);

describe('interpolateHeldRuns', () => {
  it('joins short held runs with a straight line', () => {
    const brake = values(0.4, 0.4, 0.4, 0.6, 0.6, 0.8);
    interpolateHeldRuns(brake, brake.length);
    expect(rounded(brake)).toEqual([0.4, 0.467, 0.533, 0.6, 0.7, 0.8]);
  });

  it('keeps a long hold flat before a large change', () => {
    const throttle = values(...new Array(20).fill(0.8), 0.3, 0.2);
    interpolateHeldRuns(throttle, throttle.length);
    expect(
      throttle.slice(0, 20).every((value) => value === Math.fround(0.8))
    ).toBe(true);
    expect(rounded(throttle).slice(20)).toEqual([0.3, 0.2]);
  });

  it('joins a long hold that ends in a single quantisation step', () => {
    const brake = values(...new Array(20).fill(0.429), 0.444);
    interpolateHeldRuns(brake, brake.length);
    expect(brake[10]).toBeCloseTo(0.4365, 3);
    expect(brake[20]).toBeCloseTo(0.444, 5);
  });

  it('never ramps a released pedal up to its first step', () => {
    const brake = values(...new Array(200).fill(0), 0.016, 0.032);
    interpolateHeldRuns(brake, brake.length);
    expect(brake.slice(0, 200).every((value) => value === 0)).toBe(true);
  });

  it('never ramps a step back down to a released pedal', () => {
    const brake = values(0.3, ...new Array(5).fill(0.016), 0);
    interpolateHeldRuns(brake, brake.length);
    expect(rounded(brake).slice(1, 6)).toEqual([
      0.016, 0.016, 0.016, 0.016, 0.016,
    ]);
  });

  it('keeps full throttle flat up to the lift', () => {
    const throttle = values(...new Array(200).fill(1), 0.984, 0.5);
    interpolateHeldRuns(throttle, throttle.length);
    expect(throttle.slice(0, 200).every((value) => value === 1)).toBe(true);
  });

  it('leaves the first sample of an application where it was', () => {
    const brake = values(...new Array(20).fill(0), 0.3, 0.3, 0.5);
    interpolateHeldRuns(brake, brake.length);
    expect(brake[19]).toBe(0);
    expect(brake[20]).toBeCloseTo(0.3, 5);
  });
});

describe('removeShiftThrottleSpikes', () => {
  it('flattens a downshift blip while braking', () => {
    const throttle = values(0, 0, 0.9, 0.8, 0, 0);
    const brake = values(0.8, 0.8, 0.8, 0.8, 0.8, 0.8);
    removeShiftThrottleSpikes(throttle, brake, throttle.length);
    expect(Math.max(...throttle)).toBe(0);
  });

  it('flattens an upshift cut at full throttle', () => {
    const throttle = values(1, 1, 0, 0, 1, 1);
    const brake = values(0, 0, 0, 0, 0, 0);
    removeShiftThrottleSpikes(throttle, brake, throttle.length);
    expect(Math.min(...throttle)).toBe(1);
  });

  it('keeps a lift that lasts longer than a shift', () => {
    const throttle = values(1, ...new Array(15).fill(0.2), 1);
    const brake = new Float32Array(throttle.length);
    removeShiftThrottleSpikes(throttle, brake, throttle.length);
    expect(throttle[8]).toBeCloseTo(0.2, 5);
  });

  it('keeps throttle held through a brake application', () => {
    const throttle = values(0, 0.5, 0.5, 0.5, 0.5, 0.5);
    const brake = values(0.3, 0.3, 0.3, 0.3, 0.3, 0.3);
    removeShiftThrottleSpikes(throttle, brake, throttle.length);
    expect(throttle[3]).toBeCloseTo(0.5, 5);
  });
});

describe('dropBrakeNoise', () => {
  const STEP = 1 / 63;
  const every = (seconds: number, length: number) =>
    Float32Array.from({ length }, (_, i) => i * seconds);
  const filtered = (...items: number[]) => {
    const brake = values(...items);
    dropBrakeNoise(brake, every(0.016, brake.length), brake.length);
    return rounded(brake);
  };

  it('clears a single step that comes and goes without a press', () => {
    expect(filtered(0, 0, STEP, STEP, 0, 0)).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('keeps a single step that leads into a press', () => {
    expect(filtered(0, 0, STEP, STEP, 0.095, 0.24)).toEqual([
      0, 0, 0.016, 0.016, 0.095, 0.24,
    ]);
  });

  it('keeps a single step at the end of a release', () => {
    expect(filtered(0.3, 0.12, 0.048, STEP, STEP, 0)).toEqual([
      0.3, 0.12, 0.048, 0.016, 0.016, 0,
    ]);
  });

  it('clears a foot resting on one step for longer than 100 ms before a press', () => {
    const brake = values(0, ...new Array(10).fill(STEP), 0.095, 0.24);
    dropBrakeNoise(brake, every(0.016, brake.length), brake.length);
    expect(rounded(brake)).toEqual([0, ...new Array(10).fill(0), 0.095, 0.24]);
  });

  it('clears a single step cut off by the start or end of the lap', () => {
    expect(filtered(STEP, STEP, 0, 0.5, 0, STEP)).toEqual([0, 0, 0, 0.5, 0, 0]);
  });

  it('leaves real pressure alone', () => {
    expect(filtered(0, 0.032, 0.5, 0.032, 0)).toEqual([
      0, 0.032, 0.5, 0.032, 0,
    ]);
  });
});
