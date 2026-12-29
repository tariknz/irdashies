// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { createRecordedFuelProjection } from './recordedFuel';
import { FuelProjectionProcessor } from '../../../src/app/processors/FuelProjectionProcessor';
import {
  sceneIndexAt,
  createRaceSource,
  createRecordingCache,
  decodeBytes,
  RACE_SCENES,
} from './raceRecording';

afterEach(() => vi.unstubAllGlobals());

it('plays the Road Atlanta clips on their original 60 Hz session clocks', async () => {
  const fetchAsset = vi.fn(
    async (url: string) =>
      new Response(new Uint8Array(await readFile('site/public' + url)))
  );
  vi.stubGlobal('fetch', fetchAsset);
  const cache = createRecordingCache();
  const clips = [await cache.select(0)];
  expect(fetchAsset).toHaveBeenCalledTimes(2);
  cache.prefetch(0);
  clips.push(await cache.select(1));
  expect(cache.peek(0)).toBeUndefined();
  expect(cache.peek(1)).toBe(clips[1]);
  expect(fetchAsset).toHaveBeenCalledTimes(3);
  for (let i = 2; i < RACE_SCENES.length; i++)
    clips.push(await cache.select(i));
  expect(await cache.select(0)).not.toBe(clips[0]);
  cache.dispose();
  const starts = [1694.25, 1862.25, 1743, 498, 2421, 2493];
  expect(clips.map((clip) => clip.start)).toEqual([0, 30, 43, 93, 108, 123]);
  expect(clips.at(-1)?.end).toBe(137);
  expect(clips.map((clip) => RACE_SCENES[sceneIndexAt(clip.start)])).toEqual(
    RACE_SCENES
  );
  const pit = clips[2];
  const processor = new FuelProjectionProcessor();
  processor.init(pit.session);
  const entry = createRaceSource(pit);
  entry.onTelemetry((frame) => processor.onFrame(frame));
  entry.advance(0);
  const snapshot = structuredClone(processor.snapshot());
  createRecordedFuelProjection(entry.initialFuel)(snapshot);
  expect(snapshot.fuelTankCapacity).toBeCloseTo(52);
  expect(snapshot.lastLapUsage).toBe(pit.fuelLaps[0].fuelUsed);
  expect(snapshot.projectedLapUsage).toBeCloseTo(2.624, 2);
  entry.stop();
  expect(clips[3].fields.PlayerCarTeamIncidentCount[0][0]).toBe(0);
  expect(clips[3].fields.PlayerCarTeamIncidentCount.at(-1)?.[0]).toBe(1);
  expect(pit.session.DriverInfo.DriverPitTrkPct).toBeGreaterThan(0);
  expect(pit.fields.PlayerCarInPitStall[28 * 60][0]).toBe(true);
  expect(
    Number(pit.fields.FuelLevel[37 * 60][0]) -
      Number(pit.fields.FuelLevel[26 * 60][0])
  ).toBeCloseTo(20, 0);
  expect(clips[3].fields.PlayerCarMyIncidentCount.at(-1)?.[0]).toBe(1);
  for (const [index, clip] of clips.entries()) {
    const source = createRaceSource(clip);
    expect(source.reference.lapTimeSec).toBeCloseTo(
      index === 3 ? 80.368 : 79.039,
      2
    );
    expect(source.reference.samples.distanceM.at(-1)).toBeCloseTo(4056, 0);
    const history = source.getInputHistory(400);
    expect(history).toHaveLength(400);
    expect(source.getInputHistory(1000)).toHaveLength(1000);
    expect(new Set(history.map((sample) => sample.steer)).size).toBeGreaterThan(
      1
    );
    expect(source.initialFuel.laps).toHaveLength(index === 3 ? 1 : 10);
    expect(
      source.initialFuel.laps.every(
        (lap) =>
          lap.fuelUsed > 2 &&
          lap.timestamp < Number(clip.fields.SessionTime[0][0]) * 1000
      )
    ).toBe(true);
    const start = starts[index];
    const samples: unknown[] = [];
    source.onSessionData((session) => {
      expect(session.WeekendInfo.TrackID).toBe(127);
      expect(session.DriverInfo.DriverCarIdx).toBe(21);
      expect(
        session.QualifyResultsInfo?.Results?.find(({ CarIdx }) => CarIdx === 21)
          ?.ClassPosition
      ).toBe(9);
    });
    source.onTelemetry((frame) => {
      samples.push(frame.SessionTime.value[0]);
      expect(frame.CarIdxLapDistPct.value[21]).toBe(frame.LapDistPct.value[0]);
      expect(frame.CarIdxClassPosition.value[21]).toBeGreaterThan(0);
    });
    source.advance(0);
    source.advance(0);
    source.advance(1 / 30);
    expect(source.getInputHistory(1)[0].throttle).toBe(
      clip.fields.Throttle[0][0]
    );
    expect(samples).toHaveLength(3);
    samples.forEach((value, tick) =>
      expect(value).toBeCloseTo(start + tick / 60, 5)
    );
    source.advance(2);
    expect(samples.at(-1)).toBeCloseTo(start + 2, 5);
    expect(samples.length).toBeLessThan(20);
    source.stop();
    source.advance(3);
    expect(samples.at(-1)).toBeCloseTo(start + 2, 5);

    // Pausing on a cut can mount several widgets after the seek completes.
    const paused: number[] = [];
    source.onTelemetry((frame) =>
      paused.push(Number(frame.SessionTime.value[0]))
    );
    source.refresh();
    source.refresh();
    await Promise.resolve();
    expect(paused).toHaveLength(1);
    expect(paused[0]).toBeCloseTo(start + 3, 5);
    source.stop();
  }
});

it('aborts superseded clips and cancels the remaining requests on disposal', async () => {
  const requests = new Map<string, AbortSignal>();
  vi.stubGlobal(
    'fetch',
    (url: string, { signal }: RequestInit) =>
      new Promise<Response>((_, reject) => {
        if (!signal) throw new Error('Expected cancellable request');
        requests.set(url, signal);
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        });
      })
  );
  const cache = createRecordingCache();
  const first = cache.select(0);
  const last = cache.select(5);
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  expect(requests.get('/road-atlanta/clip-5.json.gz')?.aborted).toBe(false);
  expect(requests.get('/road-atlanta/lap-1.json.gz')?.aborted).toBe(false);
  cache.dispose();
  await expect(last).rejects.toMatchObject({ name: 'AbortError' });
  expect([...requests.values()].every((signal) => signal.aborted)).toBe(true);
});

it('preserves the same telemetry bytes without native base64 support', () => {
  const expected = [0, 1, 127, 128, 254, 255];
  expect([...decodeBytes('AAF/gP7/')]).toEqual(expected);
  class LegacyBytes extends Uint8Array {}
  Object.defineProperty(LegacyBytes, 'fromBase64', { value: undefined });
  vi.stubGlobal('Uint8Array', LegacyBytes);
  expect([...decodeBytes('AAF/gP7/')]).toEqual(expected);
});
