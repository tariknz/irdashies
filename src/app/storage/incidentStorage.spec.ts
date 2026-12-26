import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import type { Incident } from '../../types/raceControl';
import { IncidentType } from '../../types/raceControl';
import logger from '../logger';

// Use a real temp directory for tests
let tmpDir: string;

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'irdashies-test-'));
  const { __resetForTests } = await import('./incidentStorage');
  __resetForTests();
});

afterEach(async () => {
  // Flush anything still pending before the directory it targets disappears.
  const { __awaitPendingWrite } = await import('./incidentStorage');
  await __awaitPendingWrite();
  fs.rmSync(tmpDir, { recursive: true });
});

function makeIncident(id: string): Incident {
  return {
    id,
    carIdx: 0,
    driverName: 'Test Driver',
    carNumber: '00',
    teamName: 'Test Team',
    sessionNum: 0,
    sessionTime: 0,
    lapNum: 1,
    replayFrameNum: 0,
    type: IncidentType.PitEntry,
    lapDistPct: 0,
    timestamp: Date.now(),
  };
}

// We need to pass the storage dir to the functions rather than use app.getPath
// So the storage module should accept an optional storageDir param for testability

describe('incidentStorage', () => {
  it('never merges, clears or prunes a legacy zero-ID incident log', async () => {
    const storage = await import('./incidentStorage');
    const file = path.join(tmpDir, 'incidents-0.json');
    const original = JSON.stringify([makeIncident('old')]);
    fs.writeFileSync(file, original);
    fs.utimesSync(file, 1, 1);
    expect(await storage.loadIncidents('0', tmpDir)).toEqual([]);
    expect(await storage.listArchivedIncidentSessions('0', tmpDir)).toEqual([]);
    await storage.appendIncident('0', makeIncident('new'), tmpDir);
    await storage.appendIncident('live:2', makeIncident('new'), tmpDir);
    await storage.clearIncidents('0', tmpDir);
    await storage.flushIncidentsOnShutdown();
    expect(fs.readFileSync(file, 'utf8')).toBe(original);
    for (let i = 1; i <= 5; i++)
      fs.writeFileSync(path.join(tmpDir, `incidents-${i}.json`), original);
    await storage.pruneOldSessions(5, tmpDir);
    expect(fs.readFileSync(file, 'utf8')).toBe(original);
    expect(fs.readdirSync(tmpDir)).toHaveLength(6);
  });

  it('loadIncidents returns [] when no file exists', async () => {
    const { loadIncidents } = await import('./incidentStorage');
    const result = await loadIncidents('session123', tmpDir);
    expect(result).toEqual([]);
  });

  it.each(['{}', 'null', '[{}]'])(
    'loadIncidents returns [] for invalid persisted shape %s',
    async (contents) => {
      const { loadIncidents } = await import('./incidentStorage');
      fs.writeFileSync(path.join(tmpDir, 'incidents-invalid.json'), contents);

      expect(await loadIncidents('invalid', tmpDir)).toEqual([]);
    }
  );

  it('redacts the storage directory from invalid-file warnings', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const { loadIncidents } = await import('./incidentStorage');
    fs.writeFileSync(path.join(tmpDir, 'incidents-private.json'), '{}');

    expect(await loadIncidents('private', tmpDir)).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      '[IncidentStorage] Incident file has an invalid shape:',
      'incidents-private.json'
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain(tmpDir);

    warn.mockRestore();
  });

  it('ignores empty session IDs without creating storage files', async () => {
    const { loadIncidents, appendIncident, clearIncidents } =
      await import('./incidentStorage');

    expect(await loadIncidents('', tmpDir)).toEqual([]);
    await appendIncident('', makeIncident('1'), tmpDir);
    await clearIncidents('', tmpDir);

    expect(fs.readdirSync(tmpDir)).toEqual([]);
  });

  it('lists archived session numbers without caching the file', async () => {
    const {
      listArchivedIncidentSessions,
      flushIncidentsOnShutdown,
      appendIncident,
      __awaitPendingWrite,
    } = await import('./incidentStorage');
    await appendIncident(
      'event',
      { ...makeIncident('a'), sessionNum: 2 },
      tmpDir
    );
    await appendIncident(
      'event',
      { ...makeIncident('b'), sessionNum: 0 },
      tmpDir
    );
    await appendIncident(
      'event',
      { ...makeIncident('c'), sessionNum: 2 },
      tmpDir
    );
    await __awaitPendingWrite();

    expect(await listArchivedIncidentSessions('event', tmpDir)).toEqual([0, 2]);

    expect(
      await listArchivedIncidentSessions('never-recorded', tmpDir)
    ).toEqual([]);
    await flushIncidentsOnShutdown();
    expect(
      fs.existsSync(path.join(tmpDir, 'incidents-never-recorded.json'))
    ).toBe(false);
  });

  it('appendIncident persists incident and is readable back', async () => {
    const { appendIncident, loadIncidents, __awaitPendingWrite } =
      await import('./incidentStorage');
    await appendIncident('session123', makeIncident('1'), tmpDir);

    const loaded = await loadIncidents('session123', tmpDir);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe('1');

    // The write is debounced; force it and check the file actually landed.
    await __awaitPendingWrite();
    const onDisk = JSON.parse(
      fs.readFileSync(path.join(tmpDir, 'incidents-session123.json'), 'utf-8')
    ) as Incident[];
    expect(onDisk).toHaveLength(1);
    expect(onDisk[0].id).toBe('1');
  });

  it('creates and updates an event log with only missing incidents', async () => {
    const { appendIncident, mergeIncidents, loadIncidents } =
      await import('./incidentStorage');
    await mergeIncidents(
      'replay123',
      [{ ...makeIncident('old'), sessionTime: 10 }],
      tmpDir
    );
    await appendIncident(
      'replay123',
      { ...makeIncident('other-session'), sessionNum: 1 },
      tmpDir
    );
    await mergeIncidents(
      'replay123',
      [
        { ...makeIncident('same-event'), sessionTime: 10.2 },
        { ...makeIncident('new'), sessionTime: 20 },
      ],
      tmpDir
    );

    expect((await loadIncidents('replay123', tmpDir)).map((i) => i.id)).toEqual(
      ['old', 'other-session', 'new']
    );
    expect(
      (
        JSON.parse(
          fs.readFileSync(path.join(tmpDir, 'incidents-replay123.json'), 'utf8')
        ) as Incident[]
      ).map((i) => i.id)
    ).toEqual(['old', 'other-session', 'new']);

    await mergeIncidents('replay123', [], tmpDir);
    expect((await loadIncidents('replay123', tmpDir)).map((i) => i.id)).toEqual(
      ['old', 'other-session', 'new']
    );
  });

  it('reports a failed merge instead of treating it as a completed scan', async () => {
    const { mergeIncidents } = await import('./incidentStorage');
    const blockedDir = path.join(tmpDir, 'blocked');
    fs.writeFileSync(blockedDir, 'file');
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const error = vi.spyOn(logger, 'error').mockImplementation(() => undefined);

    await expect(
      mergeIncidents('replay123', [makeIncident('new')], blockedDir)
    ).rejects.toThrow('Failed to persist merged incidents');

    warn.mockRestore();
    error.mockRestore();
  });

  it('clearIncidents removes the session file', async () => {
    const { appendIncident, clearIncidents, loadIncidents } =
      await import('./incidentStorage');
    await appendIncident('session123', makeIncident('1'), tmpDir);
    await clearIncidents('session123', tmpDir);
    expect(await loadIncidents('session123', tmpDir)).toEqual([]);
    expect(fs.existsSync(path.join(tmpDir, 'incidents-session123.json'))).toBe(
      false
    );
  });

  it('keeps read-only and cleared sessions off disk at shutdown', async () => {
    const {
      loadIncidents,
      appendIncident,
      clearIncidents,
      flushIncidentsOnShutdown,
    } = await import('./incidentStorage');
    await loadIncidents('viewed', tmpDir);
    await appendIncident('cleared', makeIncident('1'), tmpDir);
    await clearIncidents('cleared', tmpDir);
    await flushIncidentsOnShutdown();
    expect(fs.readdirSync(tmpDir)).toEqual([]);
  });

  it('reports a failed clear and keeps pending incidents for a later save', async () => {
    const {
      appendIncident,
      clearIncidents,
      loadIncidents,
      flushIncidentsOnShutdown,
    } = await import('./incidentStorage');
    const file = path.join(tmpDir, 'incidents-locked.json');
    await appendIncident('locked', makeIncident('first'), tmpDir);
    fs.mkdirSync(file);
    await expect(clearIncidents('locked', tmpDir)).rejects.toThrow();
    expect(
      (await loadIncidents('locked', tmpDir)).map((incident) => incident.id)
    ).toEqual(['first']);
    fs.rmdirSync(file);
    await flushIncidentsOnShutdown();
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toMatchObject([
      { id: 'first' },
    ]);
    await clearIncidents('locked', tmpDir);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('pruneOldSessions keeps all when retention is "all"', async () => {
    const {
      appendIncident,
      pruneOldSessions,
      listSessionFiles,
      __awaitPendingWrite,
    } = await import('./incidentStorage');
    await appendIncident('s1', makeIncident('1'), tmpDir);
    await appendIncident('s2', makeIncident('2'), tmpDir);
    await appendIncident('s3', makeIncident('3'), tmpDir);
    await __awaitPendingWrite();
    await pruneOldSessions('all', tmpDir);
    expect(await listSessionFiles(tmpDir)).toHaveLength(3);
  });

  it('pruneOldSessions deletes oldest files when limit exceeded', async () => {
    const {
      appendIncident,
      pruneOldSessions,
      listSessionFiles,
      __awaitPendingWrite,
    } = await import('./incidentStorage');
    await appendIncident('s1', makeIncident('1'), tmpDir);
    await appendIncident('s2', makeIncident('2'), tmpDir);
    await appendIncident('s3', makeIncident('3'), tmpDir);
    await appendIncident('s4', makeIncident('4'), tmpDir);
    await appendIncident('s5', makeIncident('5'), tmpDir);
    await appendIncident('s6', makeIncident('6'), tmpDir);
    await __awaitPendingWrite();
    for (let i = 1; i <= 6; i++) {
      const timestamp = new Date(1_000 * i);
      fs.utimesSync(
        path.join(tmpDir, `incidents-s${i}.json`),
        timestamp,
        timestamp
      );
    }
    await pruneOldSessions(5, tmpDir);
    const remaining = await listSessionFiles(tmpDir);
    expect(remaining).toHaveLength(5);
    // s1 (oldest) should be gone
    expect(remaining.some((f) => f.includes('incidents-s1.json'))).toBe(false);
  });

  it('does not recreate a pruned session from a pending write', async () => {
    const { appendIncident, pruneOldSessions, __awaitPendingWrite } =
      await import('./incidentStorage');
    for (let i = 1; i <= 6; i++) {
      await appendIncident(`s${i}`, makeIncident(String(i)), tmpDir);
    }
    await __awaitPendingWrite();
    for (let i = 1; i <= 6; i++) {
      const timestamp = new Date(1_000 * i);
      fs.utimesSync(
        path.join(tmpDir, `incidents-s${i}.json`),
        timestamp,
        timestamp
      );
    }

    await appendIncident('s1', makeIncident('pending'), tmpDir);
    await pruneOldSessions(5, tmpDir);
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(fs.existsSync(path.join(tmpDir, 'incidents-s1.json'))).toBe(false);
  });

  it('does not lose an append when another session loads concurrently', async () => {
    const { appendIncident, loadIncidents, __awaitPendingWrite } =
      await import('./incidentStorage');

    await Promise.all([
      appendIncident('sessionA', makeIncident('a1'), tmpDir),
      loadIncidents('sessionB', tmpDir),
    ]);
    await __awaitPendingWrite();

    const onDiskA = JSON.parse(
      fs.readFileSync(path.join(tmpDir, 'incidents-sessionA.json'), 'utf-8')
    ) as Incident[];
    expect(onDiskA.map((incident) => incident.id)).toEqual(['a1']);
  });

  it('does not re-read the file on every append (no read-modify-write per incident)', async () => {
    const { appendIncident, loadIncidents } = await import('./incidentStorage');
    await appendIncident('perf-session', makeIncident('1'), tmpDir);

    // Simulate something else touching the file on disk between appends.
    // If appendIncident performed a read-modify-write (the old O(n^2)
    // behaviour), the next append would pick this up and merge it in; with
    // the in-memory cache it must be completely ignored.
    const filePath = path.join(tmpDir, 'incidents-perf-session.json');
    fs.writeFileSync(filePath, JSON.stringify([makeIncident('planted')]));

    await appendIncident('perf-session', makeIncident('2'), tmpDir);
    await appendIncident('perf-session', makeIncident('3'), tmpDir);

    const loaded = await loadIncidents('perf-session', tmpDir);
    expect(loaded.map((i) => i.id)).toEqual(['1', '2', '3']);
    expect(loaded.some((i) => i.id === 'planted')).toBe(false);
  });

  it('keeps only the newest 2,000 incidents in memory and on disk', async () => {
    const { appendIncident, loadIncidents, __awaitPendingWrite } =
      await import('./incidentStorage');
    for (let i = 0; i < 2_005; i++) {
      await appendIncident('endurance', makeIncident(String(i)), tmpDir);
    }

    const loaded = await loadIncidents('endurance', tmpDir);
    expect(loaded).toHaveLength(2_000);
    expect(loaded[0].id).toBe('5');
    expect(loaded.at(-1)?.id).toBe('2004');

    await __awaitPendingWrite();
    const onDisk = JSON.parse(
      fs.readFileSync(path.join(tmpDir, 'incidents-endurance.json'), 'utf-8')
    ) as Incident[];
    expect(onDisk.map((incident) => incident.id)).toEqual(
      loaded.map((incident) => incident.id)
    );
    expect(fs.readdirSync(tmpDir).some((file) => file.endsWith('.tmp'))).toBe(
      false
    );
  });

  it('flushIncidentsOnShutdown writes the current session', async () => {
    const { appendIncident, flushIncidentsOnShutdown } =
      await import('./incidentStorage');
    await appendIncident('shutdown-session', makeIncident('1'), tmpDir);

    await flushIncidentsOnShutdown();

    const onDisk = JSON.parse(
      fs.readFileSync(
        path.join(tmpDir, 'incidents-shutdown-session.json'),
        'utf-8'
      )
    ) as Incident[];
    expect(onDisk).toHaveLength(1);
    expect(onDisk[0].id).toBe('1');
  });

  it('flushIncidentsOnShutdown cannot be overwritten by an older async snapshot', async () => {
    const { appendIncident, flushIncidentsOnShutdown, __awaitPendingWrite } =
      await import('./incidentStorage');
    await appendIncident('shutdown-race', makeIncident('old'), tmpDir);
    const olderFlush = __awaitPendingWrite();
    const newerAppend = appendIncident(
      'shutdown-race',
      makeIncident('new'),
      tmpDir
    );

    await flushIncidentsOnShutdown();
    await Promise.all([olderFlush, newerAppend]);

    const onDisk = JSON.parse(
      fs.readFileSync(
        path.join(tmpDir, 'incidents-shutdown-race.json'),
        'utf-8'
      )
    ) as Incident[];
    expect(onDisk.map((incident) => incident.id)).toEqual(['old', 'new']);
  });
});

it('rejects additions at capacity and refuses corrupt files even with a warm cache', async () => {
  const { mergeIncidents, loadIncidents } = await import('./incidentStorage');
  const { MAX_INCIDENTS_PER_SESSION } = await import('../eventHistory');
  const file = path.join(tmpDir, 'incidents-123.json');
  const before = JSON.stringify(
    Array.from({ length: MAX_INCIDENTS_PER_SESSION }, (_, i) => ({
      ...makeIncident(String(i)),
      sessionTime: 10 + i * 5,
    }))
  );
  fs.writeFileSync(file, before);
  await loadIncidents('123', tmpDir);
  await expect(
    mergeIncidents('123', [makeIncident('new')], tmpDir)
  ).rejects.toThrow();
  expect(fs.readFileSync(file, 'utf8')).toBe(before);
  fs.writeFileSync(file, '[null]');
  await expect(mergeIncidents('123', [], tmpDir)).rejects.toThrow();
  expect(fs.readFileSync(file, 'utf8')).toBe('[null]');
});

it('serializes overlapping rebuild checkpoints without losing either addition', async () => {
  const { mergeIncidents, loadIncidents, __resetForTests } =
    await import('./incidentStorage');
  await Promise.all(
    [10, 20, 30].map((sessionTime) =>
      mergeIncidents(
        '123',
        [{ ...makeIncident(String(sessionTime)), sessionTime }],
        tmpDir
      )
    )
  );
  __resetForTests();
  expect(
    (await loadIncidents('123', tmpDir)).map((item) => item.sessionTime)
  ).toEqual([10, 20, 30]);
});

it('keeps distinct off-tracks at the minimum cooldown across rescans', async () => {
  const { mergeIncidents, loadIncidents } = await import('./incidentStorage');
  const events = [100.1, 101.1, 102.4].map((sessionTime) => ({
    ...makeIncident(String(sessionTime)),
    type: IncidentType.OffTrack,
    sessionTime,
  }));
  await mergeIncidents('123', events.slice(0, 1), tmpDir);
  await mergeIncidents('123', events, tmpDir);
  await mergeIncidents('123', events, tmpDir);
  expect(await loadIncidents('123', tmpDir)).toEqual(events);
});

it('rejects overflow from pending live appends before rewriting the archive', async () => {
  const { appendIncident, mergeIncidents } = await import('./incidentStorage');
  const { MAX_INCIDENTS_PER_SESSION } = await import('../eventHistory');
  const file = path.join(tmpDir, 'incidents-123.json');
  const before = JSON.stringify(
    Array.from({ length: MAX_INCIDENTS_PER_SESSION }, (_, i) => ({
      ...makeIncident(String(i)),
      sessionTime: i,
    }))
  );
  fs.writeFileSync(file, before);
  await appendIncident('123', makeIncident('live'), tmpDir);
  await expect(mergeIncidents('123', [], tmpDir)).rejects.toThrow();
  expect(fs.readFileSync(file, 'utf8')).toBe(before);
});

it('orders a clear after an overlapping atomic rebuild write', async () => {
  const { mergeIncidents, clearIncidents, loadIncidents } =
    await import('./incidentStorage');
  const atomic = await import('./atomicFile');
  const write = atomic.writeFileAtomically;
  const started = Promise.withResolvers<undefined>();
  const release = Promise.withResolvers<undefined>();
  const spy = vi
    .spyOn(atomic, 'writeFileAtomically')
    .mockImplementationOnce(async (file, payload) => {
      started.resolve(undefined);
      await release.promise;
      await write(file, payload);
    });
  try {
    const merging = mergeIncidents('123', [makeIncident('old')], tmpDir);
    await started.promise;
    const clearing = clearIncidents('123', tmpDir);
    await new Promise((resolve) => setImmediate(resolve));
    release.resolve(undefined);
    await Promise.all([merging, clearing]);
    expect(fs.existsSync(path.join(tmpDir, 'incidents-123.json'))).toBe(false);
    expect(await loadIncidents('123', tmpDir)).toEqual([]);
  } finally {
    spy.mockRestore();
  }
});

it('notifies a rebuild before retention deletes its event', async () => {
  const { onIncidentArchiveRemoval, pruneOldSessions } =
    await import('./incidentStorage');
  const removed = vi.fn();
  const off = onIncidentArchiveRemoval(removed);
  try {
    for (let id = 1; id <= 6; id++) {
      const file = path.join(tmpDir, 'incidents-' + id + '.json');
      fs.writeFileSync(file, '[]');
      fs.utimesSync(file, id, id);
    }
    await pruneOldSessions(5, tmpDir);
    expect(removed).toHaveBeenCalledExactlyOnceWith('1');
  } finally {
    off();
  }
});
