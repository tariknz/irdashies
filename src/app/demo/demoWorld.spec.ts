import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session, Telemetry } from '@irdashies/types';
import recordedTelemetry from '../irsdk/node/utils/mock-data/telemetry.json';
import { SessionBarProcessor } from '../processors/SessionBarProcessor';
import { generateMockData } from './generateMockData';
import { windShiftBeat } from './demoScenario';

const run = (seconds: number) => {
  const bridge = generateMockData();
  let session: Session | undefined;
  bridge.onSessionData((value) => {
    session = value;
  });
  const frames: Telemetry[] = [];
  bridge.onTelemetry((frame) => frames.push(frame));
  vi.advanceTimersByTime(seconds * 1000);
  bridge.stop();
  if (!session) throw new Error('The demo published no session');
  return { session, frames };
};

const sessionBar = (session: Session, frames: Telemetry[]) => {
  const processor = new SessionBarProcessor();
  processor.init(session, 2);
  const start = frames[0]?.SessionTime?.value[0] ?? 0;
  return frames.map((frame) => {
    processor.onFrame(frame);
    return {
      elapsed: (frame.SessionTime?.value[0] ?? 0) - start,
      snapshot: processor.snapshot(),
    };
  });
};

describe('demo world', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('races a multiclass field in which every driver has an iRating and a licence', () => {
    const { session } = run(0.1);
    const drivers = session.DriverInfo.Drivers.filter(
      (driver) => !driver.CarIsPaceCar && !driver.IsSpectator
    );
    expect(session.WeekendInfo.NumCarClasses).toBeGreaterThan(1);
    expect(
      new Set(drivers.map((driver) => driver.CarClassID)).size
    ).toBeGreaterThan(1);
    for (const driver of drivers) {
      expect(driver.IRating).toBeGreaterThan(0);
      expect(driver.LicString).toMatch(/^[RDCBAP] \d\.\d\d$/);
    }
  });

  it('puts the player in a BMW M4 GT4, a car the Damage silhouette knows', () => {
    const { session } = run(0.1);
    const player = session.DriverInfo.Drivers.find(
      (driver) => driver.CarIdx === session.DriverInfo.DriverCarIdx
    );
    expect(player).toMatchObject({
      CarPath: 'bmwm4gt4',
      CarScreenName: 'BMW M4 GT4',
    });
  });

  it('reports metric display units to the session bar', () => {
    const { session, frames } = run(1);
    expect(sessionBar(session, frames).at(-1)?.snapshot.displayUnits).toBe(1);
  });

  it('shifts the wind during the wind beat and settles back after it', () => {
    const end = windShiftBeat.start + windShiftBeat.duration;
    const { session, frames } = run(end + 5);
    const samples = sessionBar(session, frames);
    const recorded = recordedTelemetry.WindDir.value[0];
    const during = samples
      .filter(({ elapsed }) => elapsed > windShiftBeat.start && elapsed < end)
      .map(({ snapshot }) => snapshot);
    const turned = during.map(({ windDirection = recorded }) =>
      Math.abs(
        Math.atan2(
          Math.sin(windDirection - recorded),
          Math.cos(windDirection - recorded)
        )
      )
    );
    expect(Math.max(...turned)).toBeGreaterThan(Math.PI / 3);
    expect(
      new Set(during.map(({ windDirection }) => windDirection?.toFixed(2))).size
    ).toBeGreaterThan(20);
    expect(
      new Set(during.map(({ windVelocity }) => windVelocity?.toFixed(2))).size
    ).toBeGreaterThan(20);
    expect(samples.at(-1)?.snapshot.windDirection).toBeCloseTo(recorded, 6);
  });
});
