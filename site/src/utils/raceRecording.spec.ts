// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { afterEach, expect, it, vi } from 'vitest';
import { createRaceSource, loadRecording } from './raceRecording';

afterEach(() => vi.unstubAllGlobals());

it('plays the two Road Atlanta cuts on their original 60 Hz session clocks', async () => {
  const asset = await readFile('site/public/road-atlanta.json.gz');
  vi.stubGlobal('fetch', async () => new Response(new Uint8Array(asset)));
  const clips = await loadRecording(new AbortController().signal);
  for (const [index, clip] of clips.entries()) {
    const source = createRaceSource(clip);
    const start = index === 0 ? 1694.25 : 1862.25;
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
  }
});
