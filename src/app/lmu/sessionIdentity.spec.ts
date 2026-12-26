import { describe, expect, it } from 'vitest';
import {
  createLmuSessionIdentity,
  lmuSessionUniqueId,
  type LmuSessionRecord,
} from './sessionIdentity';
import { mapLmuSession } from './mapSession';
import { mapLmuTelemetry } from './mapTelemetry';
import { fixture as sessionFixture } from './rawSessionFixture';
import { fixture as telemetryFixture } from './rawFixture';

const base = {
  trackName: 'Algarve International Circuit',
  session: 1,
  serverName: 'Some Server',
};

describe('lmuSessionUniqueId', () => {
  it('changes when the track does', () => {
    // The case that showed the bug: both practice, so LMU reported session 1
    // for each and every consumer kept the previous grid.
    expect(lmuSessionUniqueId(base)).not.toBe(
      lmuSessionUniqueId({ ...base, trackName: 'Circuit of the Americas' })
    );
  });

  it('changes between practice, qualifying and the race', () => {
    const ids = [1, 2, 3].map((session) =>
      lmuSessionUniqueId({ ...base, session })
    );
    expect(new Set(ids).size).toBe(3);
  });

  it('separates two servers running the same event', () => {
    // Otherwise they would share stored lap history.
    expect(lmuSessionUniqueId(base)).not.toBe(
      lmuSessionUniqueId({ ...base, serverName: 'Another Server' })
    );
  });

  it('is the same session on a rejoin', () => {
    // Stable rather than unique per join, so reconnecting finds its history.
    expect(lmuSessionUniqueId(base)).toBe(lmuSessionUniqueId({ ...base }));
  });

  it('answers for a single-player session with no server', () => {
    const offline = lmuSessionUniqueId({ trackName: 'Spa', session: 1 });
    expect(offline).toBeGreaterThan(0);
    expect(offline).toBe(
      lmuSessionUniqueId({ trackName: 'Spa', session: 1, serverName: '' })
    );
  });

  it('never returns the reserved zero', () => {
    // ReplayContextProcessor reads 0 as "no session named".
    expect(lmuSessionUniqueId({})).toBeGreaterThan(0);
  });

  it('cannot be confused by a value running into the next', () => {
    expect(lmuSessionUniqueId({ trackName: 'ab', serverName: 'c' })).not.toBe(
      lmuSessionUniqueId({ trackName: 'a', serverName: 'bc' })
    );
  });
});

/** An identity on a clock the test moves, in seconds. */
const setup = (previous: LmuSessionRecord | null = null, startAt = 1000) => {
  const time = { seconds: startAt };
  const records: LmuSessionRecord[] = [];
  const identity = createLmuSessionIdentity({
    now: () => time.seconds * 1000,
    previous,
    onRecord: (record) => records.push(record),
  });
  return { identity, records, time };
};

describe('createLmuSessionIdentity', () => {
  const sample = {
    trackName: 'Algarve International Circuit',
    session: 1,
    serverName: 'Some Server',
    currentET: 100,
    gamePhase: 5,
    playerLaps: 2,
    playerSlot: 0,
  };

  it('holds steady while a session runs on', () => {
    const { identity, time } = setup();
    const first = identity.observe(sample);
    expect(identity.lastChange()).toBe('stamp');
    time.seconds += 800;
    expect(identity.observe({ ...sample, currentET: 900, playerLaps: 7 })).toBe(
      first
    );
    expect(identity.lastChange()).toBeNull();
  });

  it('gives one id from the grid to the finish', () => {
    // Phases and clock from the Imola race, whose end time changed three
    // times on the way and used to give it four ids.
    const { identity, time } = setup();
    const ids = [
      [0, 10],
      [3, 67],
      [3, 127.2],
      [5, 127.8],
      [5, 1900],
      [8, 1940],
      [8, 1990],
    ].map(([gamePhase, currentET]) => {
      time.seconds = 1000 + currentET;
      return identity.observe({
        ...sample,
        session: 10,
        gamePhase,
        currentET,
      });
    });
    expect(new Set(ids).size).toBe(1);
  });

  it('gives a new id when the track, type or server changes', () => {
    for (const other of [
      { trackName: 'Spa' },
      { session: 10 },
      { serverName: 'Another Server' },
    ]) {
      const { identity } = setup();
      const before = identity.observe(sample);
      expect(identity.observe({ ...sample, ...other })).not.toBe(before);
      expect(identity.lastChange()).toBe('stamp');
    }
  });

  it('gives a new id when the clock goes backwards', () => {
    const { identity, time } = setup();
    const before = identity.observe({ ...sample, currentET: 3500 });
    time.seconds += 1;
    expect(identity.observe({ ...sample, currentET: 4 })).not.toBe(before);
    expect(identity.lastChange()).toBe('clock');
    const after = identity.current();
    time.seconds += 1;
    expect(identity.observe({ ...sample, currentET: 5 })).toBe(after);
    expect(identity.lastChange()).toBeNull();
  });

  it('never gives a restarted race the id of the race before', () => {
    const { identity, time } = setup();
    const seen = new Set<number>();
    for (let race = 0; race < 4; race += 1) {
      seen.add(identity.observe({ ...sample, session: 10, currentET: 5 }));
      time.seconds += 300;
      identity.observe({ ...sample, session: 10, currentET: 305 });
    }
    expect(seen.size).toBe(4);
  });

  it('gives a new id to a session that starts again after it was over', () => {
    // Its clock can land close to where the last one ended.
    const { identity, time } = setup();
    const before = identity.observe({ ...sample, gamePhase: 8 });
    time.seconds += 5;
    expect(
      identity.observe({ ...sample, gamePhase: 0, currentET: 101 })
    ).not.toBe(before);
    expect(identity.lastChange()).toBe('restart');
  });

  it('keeps the id when a finished session is paused and resumed', () => {
    const { identity } = setup();
    const before = identity.observe({ ...sample, gamePhase: 8 });
    identity.observe({ ...sample, gamePhase: 9 });
    expect(identity.observe({ ...sample, gamePhase: 8 })).toBe(before);
  });

  it('gives a new id when the clock runs ahead of real time', () => {
    // Another server without a name, further into the same kind of session.
    const { identity, time } = setup();
    const before = identity.observe(sample);
    time.seconds += 60;
    expect(identity.observe({ ...sample, currentET: 900 })).not.toBe(before);
    expect(identity.lastChange()).toBe('jump');
  });

  it('keeps the id after leaving to the menu and rejoining', () => {
    const { identity, time } = setup();
    const before = identity.observe(sample);
    // The last frame stays readable the whole time.
    for (let minute = 0; minute < 40; minute += 1) {
      time.seconds += 60;
      identity.observe(sample);
    }
    expect(identity.observe({ ...sample, currentET: 100 + 40 * 60 })).toBe(
      before
    );
  });

  it('gives a new id to a later session joined from the menu', () => {
    const { identity, time } = setup();
    const before = identity.observe(sample);
    time.seconds += 40 * 60;
    expect(identity.observe({ ...sample, currentET: 700 })).not.toBe(before);
  });

  it('keeps the id through a long pause', () => {
    const { identity, time } = setup();
    const before = identity.observe(sample);
    time.seconds += 3600;
    expect(identity.observe({ ...sample, currentET: 100.2 })).toBe(before);
  });

  it('tolerates the clock jittering on a 5 Hz source', () => {
    // Scoring publishes at 5 Hz and the loop reads it at 125, so a repeated
    // or slightly stale read is ordinary and must not look like a new session.
    const { identity } = setup();
    const first = identity.observe({ ...sample, currentET: 100 });
    expect(identity.observe({ ...sample, currentET: 99.2 })).toBe(first);
    expect(identity.observe({ ...sample, currentET: 98.5 })).toBe(first);
    expect(identity.lastChange()).toBeNull();
  });

  it('gives a new id when the lap count goes backwards in one slot', () => {
    const { identity } = setup();
    const before = identity.observe({ ...sample, playerLaps: 11 });
    expect(identity.observe({ ...sample, playerLaps: 0 })).not.toBe(before);
    expect(identity.lastChange()).toBe('laps');
  });

  it('keeps the session when the player rejoins in another slot', () => {
    // Dropped from the server after 12 laps and back in the same practice:
    // LMU hands out a new slot whose count starts at 0. Reconnecting to the
    // same event is the same session and should keep its history.
    const { identity } = setup();
    const first = identity.observe({
      ...sample,
      playerLaps: 12,
      playerSlot: 4,
    });
    identity.observe({ ...sample, playerLaps: undefined });
    expect(identity.observe({ ...sample, playerLaps: 0, playerSlot: 9 })).toBe(
      first
    );
    expect(identity.lastChange()).toBeNull();
  });

  it('ignores a blank track or server while the sim fills them in', () => {
    const { identity } = setup();
    const first = identity.observe({ ...sample, serverName: '' });
    expect(identity.observe(sample)).toBe(first);
    expect(identity.observe({ ...sample, trackName: '' })).toBe(first);
    expect(identity.observe(sample)).toBe(first);
  });

  it('keeps the id when the sim reports the end, and says it ended', () => {
    // The results stay on screen until the next session loads.
    const { identity, time } = setup();
    const before = identity.observe(sample);
    expect(identity.ended()).toBe(false);
    expect(identity.observe({ ...sample, sessionEnded: true })).toBe(before);
    expect(identity.observe(sample)).toBe(before);
    expect(identity.ended()).toBe(true);
    // Rejoined: the clock runs on.
    time.seconds += 60;
    expect(identity.observe({ ...sample, currentET: 160 })).toBe(before);
    expect(identity.ended()).toBe(false);
  });

  it('has no id before the first observation', () => {
    const { identity } = setup();
    expect(identity.current()).toBe(0);
    expect(identity.observe({})).toBeGreaterThan(0);
  });

  it('says when it gives a no-track read an id, so a snapshot can name it', () => {
    const { identity } = setup();
    const unnamed = identity.observe({ ...sample, trackName: '' });
    expect(identity.lastChange()).toBe('unnamed');
    expect(identity.observe({ ...sample, trackName: '' })).toBe(unnamed);
    expect(identity.lastChange()).toBeNull();
    expect(identity.observe(sample)).not.toBe(unnamed);
    expect(identity.lastChange()).toBe('stamp');
    // Once a session is named, a no-track read keeps its id quietly.
    const named = identity.current();
    expect(identity.observe({ ...sample, trackName: '' })).toBe(named);
    expect(identity.lastChange()).toBeNull();
  });

  describe('across a gap in reading', () => {
    const stored = (change: Partial<LmuSessionRecord> = {}) => ({
      id: 4242,
      trackName: sample.trackName,
      session: sample.session,
      serverName: sample.serverName,
      clock: 100,
      movedAt: 1_000_000,
      seenAt: 1_000_000,
      over: false,
      endedAt: null,
      ...change,
    });

    it('keeps the id over an app restart in the same session', () => {
      const { identity } = setup(stored(), 1000 + 120);
      // A blank first read must not use up the stored session.
      identity.observe({ ...sample, trackName: '' });
      expect(identity.observe({ ...sample, currentET: 220 })).toBe(4242);
      expect(identity.lastChange()).toBe('resumed');
      identity.observe({ ...sample, currentET: 220 });
      expect(identity.lastChange()).toBeNull();
    });

    it.each([
      ['the clock is behind', { currentET: 10 }, 120, {}],
      ['the clock is too far ahead', { currentET: 900 }, 120, {}],
      ['the reading is from the day before', { currentET: 500 }, 86_400, {}],
      ['a new practice stands at the same clock', {}, 86_400, {}],
      ['the stored session was over', { currentET: 105 }, 120, { over: true }],
      ['it is another track', { trackName: 'Spa' }, 120, {}],
    ])('gives a new id when %s', (_, change, gap, record) => {
      const { identity } = setup(stored(record), 1000 + gap);
      expect(identity.observe({ ...sample, ...change })).not.toBe(4242);
    });

    it('keeps the id when the sim drops out and comes back', () => {
      const { identity, time } = setup();
      const before = identity.observe(sample);
      identity.reset();
      expect(identity.current()).toBe(0);
      expect(identity.lastChange()).toBeNull();
      time.seconds += 30;
      expect(identity.observe({ ...sample, currentET: 130 })).toBe(before);
    });

    it('keeps the id over an app restart during a long pause', () => {
      const before = setup();
      const id = before.identity.observe(sample);
      for (let minute = 0; minute < 40; minute += 1) {
        before.time.seconds += 60;
        before.identity.observe({ ...sample, gamePhase: 9 });
      }
      const record = before.records.at(-1) ?? null;
      expect(record).toMatchObject({ clock: 100, movedAt: 1_000_000 });

      const at = before.time.seconds + 60;
      // Still paused, and resumed while the app was closed.
      for (const currentET of [100, 150]) {
        const { identity } = setup(record, at);
        expect(identity.observe({ ...sample, currentET })).toBe(id);
        expect(identity.lastChange()).toBe('resumed');
      }
      // Further on than the time unread allows: a later session.
      const { identity } = setup(record, at);
      expect(identity.observe({ ...sample, currentET: 700 })).not.toBe(id);
    });

    it('keeps the id over a short dropout during a long pause', () => {
      const { identity, time } = setup();
      const before = identity.observe(sample);
      time.seconds += 3600;
      identity.observe(sample);
      identity.reset();
      time.seconds += 30;
      expect(identity.observe(sample)).toBe(before);
    });

    it('remembers over an app restart that the session ended', () => {
      const before = setup();
      const id = before.identity.observe(sample);
      before.time.seconds += 5;
      before.identity.observe({ ...sample, sessionEnded: true });
      const record = before.records.at(-1) ?? null;
      expect(record).toMatchObject({ id, endedAt: 100 });

      const { identity, records, time } = setup(record, 1000 + 60);
      expect(identity.ended()).toBe(false);
      expect(identity.observe(sample)).toBe(id);
      expect(identity.ended()).toBe(true);
      // Rejoined: the clock runs on, and that is stored at once too.
      time.seconds += 5;
      expect(identity.observe({ ...sample, currentET: 105 })).toBe(id);
      expect(identity.ended()).toBe(false);
      expect(records.at(-1)).toMatchObject({ clock: 105, endedAt: null });
    });

    it('remembers the end over a dropout, but not for the next session', () => {
      const { identity, time } = setup();
      identity.observe({ ...sample, sessionEnded: true });
      identity.reset();
      expect(identity.ended()).toBe(false);
      time.seconds += 5;
      identity.observe(sample);
      expect(identity.ended()).toBe(true);
      identity.observe({ ...sample, session: 10 });
      expect(identity.ended()).toBe(false);
    });

    it('hands over a record at once, then only now and then', () => {
      const { identity, records, time } = setup();
      const id = identity.observe(sample);
      expect(records).toEqual([
        expect.objectContaining({ id, clock: 100, over: false }),
      ]);
      for (let second = 1; second <= 60; second += 1) {
        time.seconds += 1;
        identity.observe({ ...sample, currentET: 100 + second });
      }
      expect(records.map((record) => record.clock)).toEqual([100, 130, 160]);
      identity.observe({ ...sample, currentET: 160, gamePhase: 8 });
      expect(records.at(-1)).toMatchObject({ clock: 160, over: true });
    });
  });
});

describe('both mappers report the same session', () => {
  it('agrees between the frame and the snapshot', () => {
    // Consumers compare WeekendInfo.SubSessionID against SessionUniqueID on
    // the frame. If the two mappers derived it independently they could
    // disagree mid-transition, which would read as a session change on every
    // other tick.
    const identity = createLmuSessionIdentity();
    const raw = sessionFixture();
    identity.observe({
      trackName: raw.trackName,
      session: raw.session,
      serverName: raw.serverName,
      currentET: raw.currentET,
      playerLaps: 3,
    });

    const snapshot = mapLmuSession(raw, null, undefined, undefined, identity);
    const frame = mapLmuTelemetry(
      telemetryFixture(),
      undefined,
      undefined,
      undefined,
      identity
    );

    expect(snapshot.WeekendInfo.SubSessionID).toBe(identity.current());
    expect(frame.SessionUniqueID.value[0]).toBe(identity.current());
  });

  it('moves both halves together when a session rolls', () => {
    const identity = createLmuSessionIdentity();
    const raw = sessionFixture();
    const observe = (currentET: number) =>
      identity.observe({
        trackName: raw.trackName,
        session: raw.session,
        serverName: raw.serverName,
        currentET,
      });

    observe(3500);
    const before = mapLmuSession(raw, null, undefined, undefined, identity)
      .WeekendInfo.SubSessionID;
    observe(2);
    const after = mapLmuSession(raw, null, undefined, undefined, identity)
      .WeekendInfo.SubSessionID;
    const frameAfter = mapLmuTelemetry(
      telemetryFixture(),
      undefined,
      undefined,
      undefined,
      identity
    ).SessionUniqueID.value[0];

    expect(after).not.toBe(before);
    expect(frameAfter).toBe(after);
  });
});
