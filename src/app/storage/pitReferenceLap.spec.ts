import { expect, it } from 'vitest';
import { parsePitReference, readPitReference } from './pitReferenceLap';
it('rejects unsafe names before opening files', async () => {
  expect(await readPitReference('root', '../other', 'car', 1, 5000)).toBeNull();
});
it('reads v3 sectors and rejects truncated, backwards and wrong-layout laps', () => {
  const data = Buffer.alloc(1504 + 3 * 28);
  data.writeFloatLE(80, 1460);
  data.writeInt32LE(3, 1464);
  data.writeInt32LE(1, 1468);
  data.writeFloatLE(4000, 1476);
  data.writeInt32LE(3, 1480);
  data.writeFloatLE(2000, 1484);
  data.writeFloatLE(80, 1496);
  data.writeFloatLE(41, 1532);
  data.writeFloatLE(80, 1560);
  const lap = parsePitReference(data, 4000);
  expect(lap?.times[1]).toBe(41);
  expect(lap?.pointPos[1]).toBe(0.5);
  expect(parsePitReference(data, 3000)).toBeNull();
  expect(parsePitReference(data.subarray(0, -1), 4000)).toBeNull();
  data.writeFloatLE(82, 1532);
  expect(parsePitReference(data, 4000)).toBeNull();
});
