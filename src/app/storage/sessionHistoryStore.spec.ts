import { expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createSessionHistoryStore } from './sessionHistoryStore';

it('keeps saved history when a replacement exceeds the byte limit', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'session-history-'));
  const filePath = join(dir, 'history.json');
  const encode = (value: string) =>
    JSON.stringify({ version: 1, sessions: [value] });
  const live = 'originalé';
  const maxBytes = Buffer.byteLength(encode(live));
  const store = createSessionHistoryStore<string>({
    filePath,
    version: 1,
    maxBytes,
    maxSessions: 1,
    debounceMs: 1000,
    sanitize: (raw) => (raw as { sessions: string[] }).sessions,
    sameSession: () => true,
  });
  store.save(live);
  await expect(store.replaceWhere(() => true, [live + 'x'])).rejects.toThrow(
    'Session history full'
  );
  expect(store.find(() => true)).toBe(live);
  expect(await readFile(filePath, 'utf8')).toBe(encode(live));
  await rm(dir, { recursive: true, force: true });
});
