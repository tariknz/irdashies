import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readPitLaneMarkers } from './pitLaneMarkers';

describe('pit lane markers for the API', () => {
  let directory: string;
  const save = (text: string) =>
    writeFile(join(directory, 'pitLaneData.json'), text);
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'irdashies-markers-'));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('distinguishes missing or empty data from a failed read', async () => {
    expect(await readPitLaneMarkers(directory)).toEqual({});
    await save('{}');
    expect(await readPitLaneMarkers(directory)).toEqual({});
  });
  it('keeps only measured positions, including partial tracks and endpoints', async () => {
    await save(
      JSON.stringify({
        42: {
          pitEntryPct: 0,
          pitExitPct: 1,
          pitRoadEntryPct: 0.99,
          pitRoadExitPct: 0.06,
          username: 'private',
          pitEntrySource: 'manual',
        },
        57: { pitEntryPct: null, pitExitPct: 0.1, pitRoadEntryPct: null },
        58: { pitEntryPct: null, pitExitPct: null, pitRoadEntryPct: 0 },
        59: { pitEntryPct: null, pitExitPct: null },
      })
    );
    expect(await readPitLaneMarkers(directory)).toEqual({
      42: {
        pitEntryPct: 0,
        pitExitPct: 1,
        pitRoadEntryPct: 0.99,
        pitRoadExitPct: 0.06,
      },
      57: { pitEntryPct: null, pitExitPct: 0.1 },
      58: { pitEntryPct: null, pitExitPct: null, pitRoadEntryPct: 0 },
    });
  });
  it.each([
    ['invalid JSON', '{'],
    ['null root', 'null'],
    ['array root', '[]'],
    ['string root', '"private"'],
    ['nonnumeric ID', '{"track-name":{"pitEntryPct":0.9,"pitExitPct":0.1}}'],
    ['prototype ID', '{"__proto__":{"pitEntryPct":0.9,"pitExitPct":0.1}}'],
    ['zero ID', '{"0":{"pitEntryPct":0.9,"pitExitPct":0.1}}'],
    ['noncanonical ID', '{"0042":{"pitEntryPct":0.9,"pitExitPct":0.1}}'],
    [
      'unsafe numeric ID',
      '{"9007199254740992":{"pitEntryPct":0.9,"pitExitPct":0.1}}',
    ],
    ['missing exit', '{"42":{"pitEntryPct":0.9}}'],
    [
      'invalid road edge',
      '{"42":{"pitEntryPct":0.2,"pitExitPct":0.3,"pitRoadExitPct":1.1}}',
    ],
    ['negative entry', '{"42":{"pitEntryPct":-0.1,"pitExitPct":0.1}}'],
    ['exit over one', '{"42":{"pitEntryPct":0.9,"pitExitPct":1.1}}'],
    ['nonfinite position', '{"42":{"pitEntryPct":1e400,"pitExitPct":0.1}}'],
    ['string position', '{"42":{"pitEntryPct":"0.9","pitExitPct":0.1}}'],
    ['array calibration', '{"42":[]}'],
  ])('rejects %s without exposing contents or paths', async (_name, text) => {
    await save(text);
    await expect(readPitLaneMarkers(directory)).rejects.toThrow(
      /^Could not read pit lane markers$/
    );
  });
  it('bounds file size and track count', async () => {
    await save(' '.repeat(2 * 1024 * 1024) + '{}');
    await expect(readPitLaneMarkers(directory)).rejects.toThrow();
    await save(
      JSON.stringify(
        Object.fromEntries(
          Array.from({ length: 10001 }, (_, i) => [
            i + 1,
            { pitEntryPct: 0, pitExitPct: 1 },
          ])
        )
      )
    );
    await expect(readPitLaneMarkers(directory)).rejects.toThrow();
  });
});
