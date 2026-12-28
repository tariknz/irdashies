import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi } from 'vitest';
import { stageRebuild } from './rebuildArchive';
import { createSessionHistoryStore } from './sessionHistoryStore';
it('restores old files and removes new files when the final save fails', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rebuild-'));
  try {
    const original = join(dir, 'pits');
    const fresh = join(dir, 'laps');
    const blocked = join(dir, 'blocked');
    await writeFile(original, 'before');
    await writeFile(blocked, 'file');
    const publish = vi.fn();
    await expect(
      stageRebuild(undefined, async (batch) => {
        batch.stage(original, 'after', publish);
        batch.stage(fresh, 'new', publish);
        batch.stage(join(blocked, 'marker'), 'done', publish);
      })
    ).rejects.toThrow();
    expect(publish).not.toHaveBeenCalled();
    expect(await readFile(original, 'utf8')).toBe('before');
    await expect(readFile(fresh)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
it('respects retention and rejects a scan racing a live save', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rebuild-'));
  try {
    const filePath = join(dir, 'pits');
    const store = createSessionHistoryStore<string>({
      filePath,
      version: 1,
      maxBytes: 4096,
      maxSessions: 2,
      debounceMs: 1000,
      sanitize: () => [],
      sameSession: (a, b) => a === b,
    });
    const stale = store.replaceWhere(() => true, ['stale']);
    store.save('old');
    await expect(stale).rejects.toThrow('Archive changed');
    store.save('recent');
    await store.replaceWhere(() => false, ['scan']);
    expect(JSON.parse(await readFile(filePath, 'utf8')).sessions).toEqual([
      'scan',
      'recent',
    ]);
    await expect(
      stageRebuild(undefined, async (batch) => {
        await store.replaceWhere(() => false, ['rescan'], batch);
        store.save('live');
      })
    ).rejects.toThrow('Archive changed');
    await store.flush();
    expect(JSON.parse(await readFile(filePath, 'utf8')).sessions).toEqual([
      'live',
      'scan',
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
