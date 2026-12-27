import { open } from 'node:fs/promises';
import { join } from 'node:path';
import type { ReferenceLap } from '@irdashies/types';

const HEADER = 1472;
const MAX_BYTES = 2 * 1024 * 1024;

// Only the timing and distance columns of the v3 personal best are used.
// Fail closed if the layout or record format changes.
export function parsePitReference(
  data: Buffer,
  length: number
): ReferenceLap | null {
  if (data.length < HEADER || data.length > MAX_BYTES || !(length > 0))
    return null;
  const total = data.readFloatLE(1460),
    sectors = data.readInt32LE(1468);
  if (
    data.readInt32LE(1464) !== 3 ||
    sectors < 1 ||
    sectors > 99 ||
    !(total > 10 && total < 3600)
  )
    return null;
  let offset = HEADER + 32 * sectors;
  const count = (data.length - offset) / 28;
  if (!Number.isInteger(count) || count < 2) return null;
  const times = new Float32Array(count),
    pointPos = new Float32Array(count);
  let prev = 0,
    elapsed = 0,
    pointsCount = 0;
  for (let i = 0; i < sectors; i++) {
    const head = HEADER + 32 * i;
    const a = data.readFloatLE(head),
      b = data.readFloatLE(head + 4),
      n = data.readInt32LE(head + 8);
    const step = data.readFloatLE(head + 12),
      duration = data.readFloatLE(head + 24);
    if (!(
      Math.abs(a - prev) < 0.1 &&
      b > a &&
      duration > 0 &&
      n >= 2 &&
      offset + 28 * n <= data.length &&
      Math.abs(step * (n - 1) - (b - a)) < 0.1
    ))
      return null;
    let last = 0;
    for (let j = 0; j < n; j++, offset += 28) {
      const seconds = data.readFloatLE(offset);
      if (!(seconds >= last && (j !== 0 || seconds < 0.01))) return null;
      last = seconds;
      if (i && !j) continue;
      pointPos[pointsCount] = a + ((b - a) * j) / (n - 1);
      times[pointsCount] = elapsed + seconds;
      if (pointsCount && times[pointsCount] < times[pointsCount - 1])
        return null;
      pointsCount++;
    }
    if (!(Math.abs(duration - last) < 0.02)) return null;
    prev = b;
    elapsed += duration;
  }
  if (
    offset !== data.length ||
    !(Math.abs(elapsed - total) < 0.05 && Math.abs(prev / length - 1) < 0.03)
  )
    return null;
  for (let i = 0; i < pointsCount; i++) pointPos[i] /= prev;
  return {
    times,
    pointPos,
    pointsCount,
    tangents: new Float32Array(pointsCount),
    interval: 1 / (pointsCount - 1),
    startTime: 0,
    finishTime: times[pointsCount - 1],
    lastTrackedPct: 1,
    isCleanLap: true,
  };
}

export async function readPitReference(
  documents: string,
  layout: string,
  car: string,
  user: number,
  length: number
) {
  if (
    !/^[a-z0-9][a-z0-9 _-]*$/i.test(layout) ||
    !/^[a-z0-9][a-z0-9 _-]*$/i.test(car) ||
    !Number.isSafeInteger(user) ||
    user <= 0
  )
    return null;
  const handle = await open(
    join(documents, 'iRacing', 'lapfiles', layout, `${user}_${car}.blap`),
    'r'
  ).catch(() => null);
  if (!handle) return null;
  try {
    const { size } = await handle.stat();
    if (size < HEADER || size > MAX_BYTES) return null;
    const data = Buffer.alloc(size);
    const { bytesRead } = await handle.read(data);
    return bytesRead === size ? parsePitReference(data, length) : null;
  } finally {
    await handle.close();
  }
}
