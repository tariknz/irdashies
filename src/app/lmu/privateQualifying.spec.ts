import { describe, expect, it } from 'vitest';
import { CarLeftRight } from '@irdashies/types';
import type { LmuRawTelemetry } from './native';
import { mapLmuTelemetry } from './mapTelemetry';
import {
  isLaterInSameLmuEvent,
  lmuPrivateQualifying,
} from './privateQualifying';
import { fixture } from './rawFixture';

describe('lmuPrivateQualifying', () => {
  it.each([
    [0, false],
    [1, false],
    [4, false],
    [5, true],
    [8, true],
    [9, false],
    [10, false],
  ])('session %i with the setting on: %s', (session, expected) => {
    expect(lmuPrivateQualifying(session, 0, true)).toBe(expected);
  });

  it('shows everyone while the setting is off or unknown', () => {
    expect(lmuPrivateQualifying(5, 0, false)).toBe(false);
    expect(lmuPrivateQualifying(5, 0, undefined)).toBe(false);
  });

  it('shows everyone to a spectator', () => {
    expect(lmuPrivateQualifying(5, -1, true)).toBe(false);
  });
});

describe('mapLmuTelemetry in a private qualifying', () => {
  const map = (session: number, setting?: boolean) => {
    const base = fixture();
    const cars = base.vehIds.length;
    const side = new Float64Array(cars).fill(1000);
    side[base.playerVehicleIdx] = 0;
    side[base.playerVehicleIdx === 0 ? 1 : 0] = 3;
    const raw: LmuRawTelemetry = {
      ...base,
      session,
      vehTelemetryAvailable: new Uint8Array(cars).fill(1),
      vehPosX: side,
      vehPosZ: new Float64Array(cars),
      vehOriX: new Float64Array(cars),
      vehOriZ: new Float64Array(cars).fill(1),
    };
    return mapLmuTelemetry(
      raw,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      setting
    );
  };

  it('clears the blind spot and keeps the cars the standings need', () => {
    const open = map(5, false);
    expect(open.LmuPrivateQualifying?.value[0]).toBe(false);
    expect(open.CarLeftRight.value[0]).toBeGreaterThan(CarLeftRight.Clear);

    const alone = map(5, true);
    expect(alone.LmuPrivateQualifying?.value[0]).toBe(true);
    expect(alone.CarLeftRight.value[0]).toBe(CarLeftRight.Clear);
    expect(alone.LmuBlindSpotLeftLongitudinal?.value[0]).toBeNull();
    expect(alone.LmuBlindSpotRightLongitudinal?.value[0]).toBeNull();
    expect(alone.CarIdxLapDistPct).toEqual(open.CarIdxLapDistPct);
    expect(alone.CarIdxTrackSurface).toEqual(open.CarIdxTrackSurface);
    expect(alone.CarIdxPosition).toEqual(open.CarIdxPosition);
  });

  it('brings the cars back for the race of the same event', () => {
    const race = map(10, true);
    expect(race.LmuPrivateQualifying?.value[0]).toBe(false);
    expect(race.CarLeftRight.value[0]).toBeGreaterThan(CarLeftRight.Clear);
  });
});

describe('isLaterInSameLmuEvent', () => {
  const practice = {
    trackName: 'Spa',
    serverName: 'Server A',
    gameMode: 2,
    session: 1,
  };

  it('is true only when the event moves on to a later session', () => {
    const qualifying = { ...practice, session: 5 };
    expect(isLaterInSameLmuEvent(practice, qualifying)).toBe(true);
    expect(isLaterInSameLmuEvent(qualifying, practice)).toBe(false);
    expect(isLaterInSameLmuEvent(qualifying, qualifying)).toBe(false);
    expect(isLaterInSameLmuEvent(undefined, qualifying)).toBe(false);
  });

  it.each([
    { trackName: 'Monza' },
    { serverName: 'Server B' },
    { gameMode: 0 },
  ])('is false for another event: %o', (other) => {
    expect(
      isLaterInSameLmuEvent(practice, { ...practice, session: 5, ...other })
    ).toBe(false);
  });
});
