import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createLmuRestPoller,
  type LmuRestResponse,
  type LmuRestTransport,
} from './poller';
import { createLmuRestData, type LmuRestData } from './state';
import { LMU_REST_TASKS, type LmuRestTask } from './tasks';
import {
  REST_ABSENT_RETRY_MS,
  REST_MAX_INTERVAL_MS,
  REST_RETRY_DELAY_MS,
  REST_RETRY_LIMIT,
} from './constants';

const BASE_MS = 1000;

/** A repeating task whose parser we can watch, to prove parsing is skipped. */
const parseSpy = vi.fn((payload: unknown) =>
  typeof payload === 'object' && payload !== null
    ? (payload as { total?: number }).total
    : undefined
);
const applySpy = vi.fn((data: LmuRestData, value: unknown) => {
  data.cells.pitStopTime = { value: [value as number] };
});

const repeatTask: LmuRestTask = {
  id: 'repeat',
  path: '/rest/strategy/pitstop-estimate',
  mode: 'repeat',
  baseIntervalMs: BASE_MS,
  outputs: [
    {
      id: 'pitStopTime',
      target: 'telemetry',
      parse: parseSpy,
      apply: applySpy,
    },
  ],
};

const sessionTask: LmuRestTask = {
  id: 'once',
  path: '/rest/sessions',
  mode: 'once',
  baseIntervalMs: BASE_MS,
  outputs: [
    {
      id: 'timeScale',
      target: 'session',
      parse: (payload) =>
        typeof payload === 'object' && payload !== null
          ? (payload as { scale?: number }).scale
          : undefined,
      apply: (data, value) => {
        data.session.timeScale = value as number;
      },
    },
  ],
};

const ok = (body: string): LmuRestResponse => ({ ok: true, body });
const fail = (reason: 'refused' | 'timeout' | 'status'): LmuRestResponse => ({
  ok: false,
  reason,
});

/** Lets each test queue what the next request returns, per path. */
const makeTransport = (
  responder: (path: string) => LmuRestResponse
): { transport: LmuRestTransport; calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    transport: (path) => {
      calls.push(path);
      return Promise.resolve(responder(path));
    },
  };
};

/**
 * Flushes the microtasks an awaited transport resolves through.
 *
 * Not enough on its own to start the first request: activation schedules it
 * with setTimeout(0), so a timer tick is needed too -- hence `advance(0)` after
 * setActive/invalidateOnce rather than a bare settle.
 */
const settle = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

const advance = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
};

describe('createLmuRestPoller', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    parseSpy.mockClear();
    applySpy.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does nothing until activated', async () => {
    const { transport, calls } = makeTransport(() => ok('{"total":30}'));
    createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      tasks: [repeatTask],
    });

    await advance(10_000);

    expect(calls).toEqual([]);
  });

  it('requests immediately on activation rather than after an interval', async () => {
    const data = createLmuRestData();
    const { transport, calls } = makeTransport(() => ok('{"total":30}'));
    const poller = createLmuRestPoller({
      data,
      transport,
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);

    expect(calls).toEqual(['/rest/strategy/pitstop-estimate']);
    expect(data.cells.pitStopTime?.value[0]).toBe(30);
  });

  it('skips parsing entirely when the body is unchanged', async () => {
    // The whole point of the hash compare: an unchanged payload must cost one
    // hash pass, not a JSON.parse and a run through every parser.
    const { transport } = makeTransport(() => ok('{"total":30}'));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    expect(parseSpy).toHaveBeenCalledTimes(1);

    await advance(BASE_MS * 20);

    // Many more requests happened, but no further parsing.
    expect(parseSpy).toHaveBeenCalledTimes(1);
  });

  it('backs off geometrically while the body is unchanged, up to the cap', async () => {
    const { transport, calls } = makeTransport(() => ok('{"total":30}'));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    expect(calls).toHaveLength(1);

    // 1000 -> 1500 -> 2250 -> 3375 -> 5000 (capped)
    await advance(1000);
    expect(calls).toHaveLength(2);
    await advance(1499);
    expect(calls).toHaveLength(2); // not due yet
    await advance(1);
    expect(calls).toHaveLength(3);
    await advance(2250);
    expect(calls).toHaveLength(4);
    await advance(3375);
    expect(calls).toHaveLength(5);

    // From here every further request is one cap-interval apart.
    await advance(REST_MAX_INTERVAL_MS);
    expect(calls).toHaveLength(6);
    await advance(REST_MAX_INTERVAL_MS - 1);
    expect(calls).toHaveLength(6);
  });

  it('returns to the base interval the moment the body changes', async () => {
    let total = 30;
    const { transport, calls } = makeTransport(() => ok(`{"total":${total}}`));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    // Let it back off well past the base interval.
    await advance(1000);
    await advance(1500);
    await advance(2250);
    const backedOff = calls.length;

    total = 45;
    await advance(3375);
    expect(calls).toHaveLength(backedOff + 1);

    // Base interval again, not the backed-off one.
    await advance(BASE_MS);
    expect(calls).toHaveLength(backedOff + 2);
  });

  it('runs a one-shot task exactly once per activation', async () => {
    const data = createLmuRestData();
    const { transport, calls } = makeTransport(() => ok('{"scale":6}'));
    const poller = createLmuRestPoller({
      data,
      transport,
      tasks: [sessionTask],
    });

    poller.setActive(true);
    await advance(0);
    await advance(60_000);

    expect(calls).toEqual(['/rest/sessions']);
    expect(data.session.timeScale).toBe(6);
  });

  it('bumps the revision for a session value but not a telemetry one', async () => {
    // This is what the bridge watches to force a session republish, so a
    // telemetry-only change must not trigger a full session rebuild.
    const data = createLmuRestData();
    const { transport } = makeTransport((path) =>
      path === '/rest/sessions' ? ok('{"scale":6}') : ok('{"total":30}')
    );
    const poller = createLmuRestPoller({
      data,
      transport,
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    expect(data.cells.pitStopTime?.value[0]).toBe(30);
    expect(data.revision).toBe(0);

    poller.stop();

    const sessionData = createLmuRestData();
    const sessionPoller = createLmuRestPoller({
      data: sessionData,
      transport,
      tasks: [sessionTask],
    });
    sessionPoller.setActive(true);
    await advance(0);

    expect(sessionData.revision).toBe(1);
  });

  it('re-runs one-shot tasks on invalidateOnce, leaving repeats alone', async () => {
    const { transport, calls } = makeTransport((path) =>
      path === '/rest/sessions' ? ok('{"scale":6}') : ok('{"total":30}')
    );
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      tasks: [sessionTask, repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    const before = calls.filter((p) => p === '/rest/sessions').length;
    expect(before).toBe(1);

    poller.invalidateOnce();
    await advance(0);

    expect(calls.filter((p) => p === '/rest/sessions')).toHaveLength(2);
  });

  it('resets a task, clearing its outputs and rereading the same body', async () => {
    const data = createLmuRestData();
    const cleared = vi.fn();
    const gridTask: LmuRestTask = {
      id: 'grid',
      path: '/rest/watch/standings',
      mode: 'repeat',
      baseIntervalMs: BASE_MS,
      outputs: [
        {
          id: 'carNumbers',
          target: 'session',
          parse: (payload) =>
            typeof payload === 'object' && payload !== null
              ? (payload as { number?: string }).number
              : undefined,
          unchanged: (current, value) =>
            current.session.carNumbers?.[0] === value,
          apply: (current, value) => {
            current.session.carNumbers = { 0: value as string };
          },
          clear: (current) => {
            delete current.session.carNumbers;
            cleared();
          },
        },
      ],
    };
    const { transport, calls } = makeTransport(() => ok('{"number":"1"}'));
    const poller = createLmuRestPoller({
      data,
      transport,
      tasks: [gridTask],
    });

    poller.setActive(true);
    await advance(0);
    expect(data.session.carNumbers).toEqual({ 0: '1' });
    const revision = data.revision;

    poller.resetTask('grid');
    expect(data.session.carNumbers).toBeUndefined();
    expect(cleared).toHaveBeenCalledTimes(1);
    expect(data.revision).toBe(revision + 1);
    await advance(0);

    expect(calls).toHaveLength(2);
    expect(data.session.carNumbers).toEqual({ 0: '1' });
    poller.stop();
  });

  it('invalidates the transport for a reset task and on deactivation', async () => {
    const invalidate = vi.fn();
    const resetTransport = vi.fn();
    const { transport } = makeTransport(() => ok('{"total":30}'));
    const invalidatedTransport: LmuRestTransport = Object.assign(transport, {
      invalidate,
      reset: resetTransport,
    });
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport: invalidatedTransport,
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    poller.resetTask('repeat');
    expect(invalidate).toHaveBeenCalledWith('/rest/strategy/pitstop-estimate');

    poller.setActive(false);
    expect(resetTransport).toHaveBeenCalledTimes(1);
    poller.stop();
  });

  it('drops a response requested before invalidateOnce and asks again', async () => {
    const data = createLmuRestData();
    const pending: ((response: LmuRestResponse) => void)[] = [];
    const calls: string[] = [];
    const transport: LmuRestTransport = (path) => {
      calls.push(path);
      return new Promise((resolve) => pending.push(resolve));
    };
    const poller = createLmuRestPoller({
      data,
      transport,
      tasks: [sessionTask],
    });

    poller.setActive(true);
    await advance(0);
    expect(calls).toHaveLength(1);

    poller.invalidateOnce();
    pending[0](ok('{"scale":6}'));
    await advance(0);
    expect(data.session.timeScale).toBeUndefined();
    expect(calls).toHaveLength(2);

    pending[1](ok('{"scale":8}'));
    await advance(0);
    expect(data.session.timeScale).toBe(8);
  });

  it('retries a failing task, then gives up and logs once', async () => {
    const logger = { info: vi.fn(), warn: vi.fn() };
    // Timeout rather than refused: a refusal on a first request means the whole
    // API is absent, which is a different path.
    const { transport, calls } = makeTransport(() => fail('timeout'));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      logger,
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    for (let i = 0; i < REST_RETRY_LIMIT; i++) {
      await advance(REST_RETRY_DELAY_MS);
    }
    const afterGivingUp = calls.length;

    expect(afterGivingUp).toBe(REST_RETRY_LIMIT);
    expect(logger.warn).toHaveBeenCalledTimes(1);

    // Latched off: no further requests however long we wait.
    await advance(60_000);
    expect(calls).toHaveLength(afterGivingUp);
  });

  it('logs what an output reports, once per changed response', async () => {
    // A parser's report goes through the poller's logger, so parsers stay
    // free of IO; and only a body that changed is parsed at all, so an
    // answer repeated every poll is reported once.
    const logger = { info: vi.fn(), warn: vi.fn() };
    const reportingTask: LmuRestTask = {
      ...repeatTask,
      outputs: [
        {
          ...repeatTask.outputs[0],
          report: (value) => `total is ${String(value)}`,
        },
      ],
    };
    const { transport } = makeTransport(() => ok('{"total":7}'));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      logger,
      tasks: [reportingTask],
    });

    poller.setActive(true);
    await advance(0);
    await advance(REST_MAX_INTERVAL_MS * 3);

    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith('total is 7');
  });

  it('treats a refusal on the first request as the API being absent', async () => {
    // An older LMU has no REST API. That must cost one failed connect for the
    // whole poller, not three per task.
    const logger = { info: vi.fn(), warn: vi.fn() };
    const { transport, calls } = makeTransport(() => fail('refused'));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      logger,
      tasks: [repeatTask, sessionTask],
    });

    poller.setActive(true);
    await advance(0);
    const firstPass = calls.length;
    // Before the retry falls due, nothing more is attempted.
    await advance(20_000);

    expect(firstPass).toBeLessThanOrEqual(2);
    expect(calls).toHaveLength(firstPass);
    expect(logger.info).toHaveBeenCalledTimes(1);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('probes again a while after the API looked absent', async () => {
    // The latch used to hold for the life of the process, on the reasoning
    // that a build without a REST API will not grow one. But the API is a
    // server inside the sim, and its port need not be open at the moment the
    // app first reaches shared memory -- so one refusal during that window
    // turned every REST value off for the whole run.
    let refuse = true;
    const { transport, calls } = makeTransport(() =>
      refuse ? fail('refused') : ok('{"total":30}')
    );
    const data = createLmuRestData();
    const poller = createLmuRestPoller({
      data,
      transport,
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    const afterGivingUp = calls.length;

    refuse = false;
    // The latch lifts at 30s and the tasks then schedule at their own
    // interval, so the request lands just after the boundary.
    await advance(31_000);

    expect(calls.length).toBeGreaterThan(afterGivingUp);
    expect(data.cells.pitStopTime?.value[0]).toBe(30);
  });

  it('backs the retry off rather than probing a missing API forever', async () => {
    // An installation that really has no REST API should settle at the
    // occasional failed connect, not a steady drip.
    const { transport, calls } = makeTransport(() => fail('refused'));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    await advance(31_000);
    const afterFirstRetry = calls.length;
    expect(afterFirstRetry).toBeGreaterThan(0);
    // The second wait is 60s, so a 30s window adds nothing.
    await advance(30_000);
    expect(calls).toHaveLength(afterFirstRetry);

    await advance(31_000);
    expect(calls.length).toBeGreaterThan(afterFirstRetry);
  });

  it('starts a fresh short probe on the next activation', async () => {
    const { transport, calls } = makeTransport(() => fail('refused'));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    const probes = calls.length;

    poller.setActive(false);
    poller.setActive(true);
    await advance(0);

    expect(calls.length).toBeGreaterThan(probes);
  });

  it('discards a response that arrives after a reset', async () => {
    // Deactivating and reactivating while a request is outstanding used to
    // pass the stopped/active check, so the previous session's body was
    // applied into data that had just been cleared.
    let release: ((value: LmuRestResponse) => void) | undefined;
    const data = createLmuRestData();
    const poller = createLmuRestPoller({
      data,
      transport: () =>
        new Promise<LmuRestResponse>((resolve) => {
          release = resolve;
        }),
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    expect(release).toBeDefined();

    poller.setActive(false);
    poller.setActive(true);
    release?.(ok('{"total":30}'));
    await advance(0);

    expect(data.cells.pitStopTime?.value[0] ?? 0).toBe(0);
  });

  it('keeps polling after discarding a response from before a reset', async () => {
    // Discarding the stale response was only half of it. The reactivation
    // tried to start this task, found inFlight still true from the request
    // that was yet to settle, and scheduled nothing -- so the task then
    // polled nothing at all for the rest of the session.
    let release: ((value: LmuRestResponse) => void) | undefined;
    let served = 0;
    const data = createLmuRestData();
    const poller = createLmuRestPoller({
      data,
      transport: () => {
        served += 1;
        if (served === 1) {
          return new Promise<LmuRestResponse>((resolve) => {
            release = resolve;
          });
        }
        return Promise.resolve(ok('{"total":42}'));
      },
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    poller.setActive(false);
    poller.setActive(true);

    // The first request settles late. Its body is thrown away -- the test
    // above covers that -- and what matters here is that the task goes on to
    // poll again rather than falling silent.
    release?.(ok('{"total":30}'));
    await advance(1000);

    expect(served).toBeGreaterThan(1);
    expect(data.cells.pitStopTime?.value[0]).toBe(42);
  });

  it('clears the data and publishes the clear when deactivated', async () => {
    const data = createLmuRestData();
    const { transport } = makeTransport((path) =>
      path === '/rest/sessions' ? ok('{"scale":6}') : ok('{"total":30}')
    );
    const poller = createLmuRestPoller({
      data,
      transport,
      tasks: [repeatTask, sessionTask],
    });

    poller.setActive(true);
    await advance(0);
    expect(data.cells.pitStopTime).toBeDefined();
    const revisionWhenPopulated = data.revision;

    poller.setActive(false);

    expect(data.cells).toEqual({});
    expect(data.session).toEqual({});
    // A stale estimate left on screen reads as current, so the clear has to
    // reach the renderer too.
    expect(data.revision).toBeGreaterThan(revisionWhenPopulated);
  });

  it('stops requesting after stop()', async () => {
    const { transport, calls } = makeTransport(() => ok('{"total":30}'));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    const before = calls.length;

    poller.stop();
    await advance(60_000);

    expect(calls).toHaveLength(before);
  });

  it('survives a transport that rejects instead of resolving', async () => {
    // The contract says resolve, but an unhandled rejection here would kill the
    // chain silently.
    const calls: string[] = [];
    const transport: LmuRestTransport = (path) => {
      calls.push(path);
      return Promise.reject(new Error('boom'));
    };
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    await advance(REST_RETRY_DELAY_MS);

    expect(calls.length).toBeGreaterThan(0);
    expect(() => poller.stop()).not.toThrow();
  });

  it('keeps a non-JSON body from being re-parsed every interval', async () => {
    const { transport } = makeTransport(() => ok('<html>nope</html>'));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    await advance(BASE_MS * 10);

    // Never parsed successfully, so never applied -- and the hash is retained,
    // so the body is not decoded again.
    expect(applySpy).not.toHaveBeenCalled();
  });
});

describe('createLmuRestPoller with a pending source', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    parseSpy.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps retrying a pending path without spending a retry', async () => {
    // What a tape does early in playback: the path is real, the record has
    // simply not gone by yet. Three of these must not latch the task off.
    const { transport, calls } = makeTransport(() => ({
      ok: false,
      reason: 'pending' as const,
    }));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    for (let i = 0; i < 10; i++) await advance(BASE_MS);

    // Still asking, well past the retry limit.
    expect(calls.length).toBeGreaterThan(REST_RETRY_LIMIT + 5);
  });

  it('retries a pending path at the base interval, not a backed-off one', async () => {
    const { transport, calls } = makeTransport(() => ({
      ok: false,
      reason: 'pending' as const,
    }));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    const first = calls.length;

    await advance(BASE_MS);
    expect(calls).toHaveLength(first + 1);
    await advance(BASE_MS);
    expect(calls).toHaveLength(first + 2);
  });

  it('does not make a slow task wait its whole interval for a body', async () => {
    // The standings poll every ten seconds. Reset at a session boundary, they
    // are asked for just before the tape reaches the new session's record.
    let body: string | null = null;
    const { transport } = makeTransport(() =>
      body === null
        ? { ok: false, reason: 'pending' as const }
        : { ok: true, body }
    );
    const data = createLmuRestData();
    const poller = createLmuRestPoller({
      data,
      transport,
      tasks: [{ ...repeatTask, baseIntervalMs: 10_000 }],
    });

    poller.setActive(true);
    await advance(0);
    body = '{"total":41}';
    await advance(REST_RETRY_DELAY_MS);

    expect(data.cells.pitStopTime?.value[0]).toBe(41);
    poller.stop();
  });

  it('starts serving as soon as the tape produces a body', async () => {
    let body: string | null = null;
    const { transport } = makeTransport(() =>
      body === null
        ? { ok: false, reason: 'pending' as const }
        : { ok: true, body }
    );
    const data = createLmuRestData();
    const poller = createLmuRestPoller({
      data,
      transport,
      tasks: [repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    expect(data.cells.pitStopTime).toBeUndefined();

    body = '{"total":41}';
    await advance(BASE_MS);

    expect(data.cells.pitStopTime?.value[0]).toBe(41);
  });
});

/**
 * A path LMU answers only in some states -- the spectator camera, which is
 * not readable from the main menu.
 */
const OPTIONAL_MAX_MS = 2000;
const optionalTask: LmuRestTask = {
  id: 'optional',
  path: '/rest/watch/focus',
  mode: 'repeat',
  baseIntervalMs: BASE_MS,
  maxIntervalMs: OPTIONAL_MAX_MS,
  optional: true,
  outputs: [
    {
      id: 'focusCarIdx',
      target: 'telemetry',
      parse: (payload) => (typeof payload === 'number' ? payload : undefined),
      apply: (data, value) => {
        data.cells.focusCarIdx = { value: [value as number] };
      },
      clear: (data) => {
        delete data.cells.focusCarIdx;
      },
    },
  ],
};

describe('createLmuRestPoller with an optional task', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('never gives up on it, however long it has been failing', async () => {
    // The bug this exists for: the app activates the moment LMU is running,
    // which is the main menu, so three failures latched the spectator camera
    // off seconds after launch and it never polled again -- the feature was
    // dead by the time anyone opened the spectator view.
    const logger = { info: vi.fn(), warn: vi.fn() };
    const { transport, calls } = makeTransport(() => fail('status'));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      logger,
      tasks: [optionalTask],
    });

    poller.setActive(true);
    await advance(0);
    await advance(600_000);

    expect(calls.length).toBeGreaterThan(REST_RETRY_LIMIT);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('says so once, not once per probe', async () => {
    const logger = { info: vi.fn(), warn: vi.fn() };
    const { transport } = makeTransport(() => fail('status'));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      logger,
      tasks: [optionalTask],
    });

    poller.setActive(true);
    await advance(0);
    await advance(600_000);

    expect(logger.info).toHaveBeenCalledTimes(1);
  });

  it('picks it up the moment it starts answering', async () => {
    const logger = { info: vi.fn(), warn: vi.fn() };
    const data = createLmuRestData();
    let serving = false;
    const { transport } = makeTransport(() =>
      serving ? ok('8') : fail('status')
    );
    const poller = createLmuRestPoller({
      data,
      transport,
      logger,
      tasks: [optionalTask],
    });

    poller.setActive(true);
    await advance(0);
    await advance(600_000);
    expect(data.cells.focusCarIdx).toBeUndefined();

    // The viewer opens the spectator view.
    serving = true;
    await advance(OPTIONAL_MAX_MS * 2);

    expect(data.cells.focusCarIdx?.value[0]).toBe(8);
    // One line for the absence, one for the recovery.
    expect(logger.info).toHaveBeenCalledTimes(2);
  });

  it('backs off to its own ceiling, not the shared one', async () => {
    // Taking five seconds to follow the camera would read as not following
    // it, so this task's backoff stops sooner.
    const { transport, calls } = makeTransport(() => ok('8'));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      tasks: [optionalTask],
    });

    poller.setActive(true);
    await advance(0);
    // Long enough for an unchanged body to have backed off as far as it goes.
    await advance(REST_MAX_INTERVAL_MS * 10);
    const settled = calls.length;

    await advance(OPTIONAL_MAX_MS);
    expect(calls.length).toBeGreaterThan(settled);
  });

  it('still follows the camera after a spell of failures', async () => {
    const data = createLmuRestData();
    let slot: number | null = null;
    const { transport } = makeTransport(() =>
      slot === null ? fail('status') : ok(String(slot))
    );
    const poller = createLmuRestPoller({
      data,
      transport,
      tasks: [optionalTask],
    });

    poller.setActive(true);
    await advance(600_000);

    for (const watched of [8, 10, 13]) {
      slot = watched;
      await advance(OPTIONAL_MAX_MS * 2);
      expect(data.cells.focusCarIdx?.value[0]).toBe(watched);
    }
  });

  it('drops the last answer once it stops answering', async () => {
    // The viewer spectates car 7, then takes their own car: the path stops
    // answering, and car 7 must not stay focused while they drive.
    const data = createLmuRestData();
    let serving = true;
    const { transport } = makeTransport(() =>
      serving ? ok('7') : fail('status')
    );
    const poller = createLmuRestPoller({
      data,
      transport,
      tasks: [optionalTask],
    });

    poller.setActive(true);
    await advance(0);
    expect(data.cells.focusCarIdx?.value[0]).toBe(7);

    serving = false;
    await advance(OPTIONAL_MAX_MS * 2);
    expect(data.cells.focusCarIdx).toBeUndefined();

    // The same body as before it went quiet is still news.
    serving = true;
    await advance(OPTIONAL_MAX_MS * 2);
    expect(data.cells.focusCarIdx?.value[0]).toBe(7);
  });
});

/**
 * A session-targeted task whose body differs on every poll, as
 * `/rest/watch/standings` does -- it carries live positions.
 */
const movingBodyTask: LmuRestTask = {
  id: 'moving',
  path: '/rest/watch/standings',
  mode: 'repeat',
  baseIntervalMs: BASE_MS,
  outputs: [
    {
      id: 'teamNames',
      target: 'session',
      parse: (payload) =>
        typeof payload === 'object' && payload !== null
          ? (payload as { team?: string }).team
          : undefined,
      unchanged: (data, value) => data.session.teamNames?.[0] === value,
      apply: (data, value) => {
        data.session.teamNames = { 0: value as string };
      },
    },
  ],
};

describe('createLmuRestPoller and an output that reports no change', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not bump the revision when the value is unchanged', async () => {
    // The revision forces a full snapshot rebuild and a whole-object
    // broadcast. A body that moves every poll for reasons this output does
    // not read must not cost one each time.
    const data = createLmuRestData();
    let tick = 0;
    const { transport } = makeTransport(() =>
      // Same team, different body each time -- a position moving.
      ok(JSON.stringify({ team: 'Proton', position: (tick += 1) }))
    );
    const poller = createLmuRestPoller({
      data,
      transport,
      tasks: [movingBodyTask],
    });

    poller.setActive(true);
    await advance(0);
    const afterFirst = data.revision;
    expect(data.session.teamNames).toEqual({ 0: 'Proton' });

    await advance(BASE_MS * 10);
    expect(data.revision).toBe(afterFirst);
  });

  it('still bumps it when the value does change', async () => {
    const data = createLmuRestData();
    let team = 'Proton';
    const { transport } = makeTransport(() => ok(JSON.stringify({ team })));
    const poller = createLmuRestPoller({
      data,
      transport,
      tasks: [movingBodyTask],
    });

    poller.setActive(true);
    await advance(0);
    const afterFirst = data.revision;

    team = 'Vista AF Corse';
    await advance(BASE_MS * 2);

    expect(data.revision).toBeGreaterThan(afterFirst);
    expect(data.session.teamNames).toEqual({ 0: 'Vista AF Corse' });
  });

  it('leaves an output with no predicate counting as a change', async () => {
    // Every existing output has none, and must behave exactly as before.
    const data = createLmuRestData();
    let scale = 1;
    const { transport } = makeTransport(() =>
      ok(JSON.stringify({ scale: (scale += 1) }))
    );
    const poller = createLmuRestPoller({
      data,
      transport,
      tasks: [{ ...sessionTask, mode: 'repeat' }],
    });

    poller.setActive(true);
    await advance(0);
    const afterFirst = data.revision;

    await advance(BASE_MS * 2);
    expect(data.revision).toBeGreaterThan(afterFirst);
  });
});

/**
 * The teams payload, polled only in bursts the bridge starts: two seconds
 * apart, for at most sixteen.
 */
const BURST_INTERVAL_MS = 2000;
const BURST_MS = 16_000;
const burstTask: LmuRestTask = {
  id: 'burst',
  path: '/rest/multiplayer/teams',
  mode: 'burst',
  baseIntervalMs: BURST_INTERVAL_MS,
  burstMs: BURST_MS,
  outputs: [
    {
      id: 'nationalities',
      target: 'session',
      parse: (payload) =>
        typeof payload === 'object' && payload !== null
          ? (payload as { codes?: Record<string, string> }).codes
          : undefined,
      apply: (data, value) => {
        data.session.nationalities = value as Record<string, string>;
      },
    },
  ],
};

describe('createLmuRestPoller with a burst task', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const setup = (responder: (path: string) => LmuRestResponse) => {
    const logger = { info: vi.fn(), warn: vi.fn() };
    const { transport, calls } = makeTransport(responder);
    const data = createLmuRestData();
    const poller = createLmuRestPoller({
      data,
      transport,
      logger,
      tasks: [burstTask],
    });
    return { poller, calls, data, logger };
  };

  it('never polls on its own, only after a burst is asked for', async () => {
    const { poller, calls } = setup(() => ok('{"codes":{"A":"FR"}}'));

    poller.setActive(true);
    await advance(60_000);

    expect(calls).toEqual([]);
  });

  it('waits the delay, then polls until the check passes', async () => {
    let body = '{"codes":{"A":"FR"}}';
    const { poller, calls, data, logger } = setup(() => ok(body));
    poller.setActive(true);
    await advance(0);

    poller.burst('burst', {
      delayMs: 1000,
      isComplete: () => data.session.nationalities?.B !== undefined,
    });
    await advance(999);
    expect(calls).toHaveLength(0);
    await advance(1);
    expect(calls).toHaveLength(1);

    await advance(BURST_INTERVAL_MS);
    expect(calls).toHaveLength(2);

    body = '{"codes":{"A":"FR","B":"DE"}}';
    await advance(BURST_INTERVAL_MS);
    expect(calls).toHaveLength(3);
    expect(data.session.nationalities).toEqual({ A: 'FR', B: 'DE' });

    await advance(BURST_MS);
    expect(calls).toHaveLength(3);
    expect(logger.info).toHaveBeenCalledWith(
      '[lmuRest] /rest/multiplayer/teams: complete after 3 polls, 4.0s'
    );
  });

  it('gives up once the burst has run its length', async () => {
    const { poller, calls, logger } = setup(() => ok('{"codes":{"A":"FR"}}'));
    poller.setActive(true);
    await advance(0);

    poller.burst('burst', { delayMs: 1000, isComplete: () => false });
    await advance(1000 + BURST_MS + 60_000);

    // A poll at 0, 2, ... 16 s after the first: none past the end.
    expect(calls).toHaveLength(BURST_MS / BURST_INTERVAL_MS + 1);
    expect(logger.info).toHaveBeenCalledWith(
      '[lmuRest] /rest/multiplayer/teams: stopped incomplete after 9 polls, 16.0s'
    );
  });

  it('runs its whole length when there is nothing to wait for', async () => {
    const { poller, calls, logger } = setup(() => ok('{"codes":{"A":"FR"}}'));
    poller.setActive(true);
    await advance(0);

    poller.burst('burst', { delayMs: 0 });
    await advance(BURST_MS + 60_000);

    expect(calls).toHaveLength(BURST_MS / BURST_INTERVAL_MS + 1);
    expect(logger.info).toHaveBeenCalledWith(
      '[lmuRest] /rest/multiplayer/teams: finished after 9 polls, 16.0s'
    );
  });

  it('starts over, delay and length, when asked again', async () => {
    const { poller, calls } = setup(() => ok('{"codes":{"A":"FR"}}'));
    poller.setActive(true);
    await advance(0);

    poller.burst('burst', { delayMs: 1000, isComplete: () => false });
    await advance(500);
    // A second driver arriving before the first poll pushes it back.
    poller.burst('burst', { delayMs: 1000, isComplete: () => false });
    await advance(999);
    expect(calls).toHaveLength(0);
    await advance(1);
    expect(calls).toHaveLength(1);

    // Twelve seconds in, another arrival buys a fresh sixteen.
    await advance(12_000);
    poller.burst('burst', { delayMs: 1000, isComplete: () => false });
    const before = calls.length;
    await advance(1000 + BURST_MS + 60_000);

    expect(calls.length - before).toBe(BURST_MS / BURST_INTERVAL_MS + 1);
  });

  it('rides out failures inside a burst without latching the task off', async () => {
    let answer: LmuRestResponse = fail('status');
    const { poller, calls, data, logger } = setup(() => answer);
    poller.setActive(true);
    await advance(0);

    poller.burst('burst', { delayMs: 0, isComplete: () => false });
    await advance(BURST_MS + 60_000);
    expect(calls.length).toBeGreaterThan(REST_RETRY_LIMIT);
    expect(logger.warn).not.toHaveBeenCalled();

    // The next burst still runs.
    answer = ok('{"codes":{"A":"FR"}}');
    poller.burst('burst', {
      delayMs: 0,
      isComplete: () => data.session.nationalities?.A !== undefined,
    });
    await advance(0);
    expect(data.session.nationalities).toEqual({ A: 'FR' });
  });

  it('waits on a pending source, then gives the burst its full length', async () => {
    // A tape whose first teams record comes late. Spending the window on the
    // wait ended the burst before the record it was started for.
    let pending = true;
    const { poller, calls, logger } = setup(() =>
      pending ? { ok: false, reason: 'pending' } : ok('{"codes":{"A":"FR"}}')
    );
    poller.setActive(true);
    await advance(0);

    poller.burst('burst', { delayMs: 0, isComplete: () => false });
    await advance(40_000);
    const waited = calls.length;
    expect(waited).toBe(40_000 / BURST_INTERVAL_MS + 1);

    pending = false;
    await advance(BURST_MS + 60_000);

    expect(calls.length - waited).toBe(BURST_MS / BURST_INTERVAL_MS + 1);
    expect(logger.info).toHaveBeenCalledWith(
      '[lmuRest] /rest/multiplayer/teams: stopped incomplete after 9 polls, 16.0s'
    );
  });

  it('gives a burst its full length once an absent API turns up', async () => {
    let up = false;
    const { poller, calls } = setup(() =>
      up ? ok('{"codes":{"A":"FR"}}') : fail('refused')
    );
    poller.setActive(true);
    await advance(0);

    poller.burst('burst', { delayMs: 0 });
    await advance(0);
    expect(calls).toHaveLength(1);

    up = true;
    await advance(REST_ABSENT_RETRY_MS + BURST_MS + 60_000);
    // The refused one, then a poll every interval rather than a single one.
    expect(calls.length).toBeGreaterThan(BURST_MS / BURST_INTERVAL_MS);
  });

  it('drops a burst when deactivated', async () => {
    const { poller, calls } = setup(() => ok('{"codes":{"A":"FR"}}'));
    poller.setActive(true);
    await advance(0);
    poller.burst('burst', { delayMs: 1000, isComplete: () => false });

    poller.setActive(false);
    poller.setActive(true);
    await advance(60_000);

    expect(calls).toEqual([]);
  });

  it('ignores a burst asked of a task that is not one', async () => {
    const { transport, calls } = makeTransport(() => ok('{"total":30}'));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      tasks: [sessionTask],
    });
    poller.setActive(true);
    await advance(0);
    const afterActivation = calls.length;

    poller.burst('once', { delayMs: 0, isComplete: () => false });
    await advance(60_000);

    expect(calls.length).toBe(afterActivation);
  });

  it('reads the same body again only when the burst asks to', async () => {
    const { poller, data } = setup(() => ok('{"codes":{"A":"FR"}}'));
    poller.setActive(true);
    await advance(0);

    poller.burst('burst', { delayMs: 0, isComplete: () => true });
    await advance(0);
    const afterFirst = data.revision;
    data.session.nationalities = undefined;

    poller.burst('burst', { delayMs: 0, isComplete: () => true });
    await advance(0);
    expect(data.revision).toBe(afterFirst);
    expect(data.session.nationalities).toBeUndefined();

    poller.burst('burst', {
      delayMs: 0,
      isComplete: () => true,
      rereadBody: true,
    });
    await advance(0);
    expect(data.revision).toBe(afterFirst + 1);
    expect(data.session.nationalities).toEqual({ A: 'FR' });
  });

  describe('with an answer still on its way when a burst starts afresh', () => {
    const setupHeld = () => {
      const answers: ((response: LmuRestResponse) => void)[] = [];
      const data = createLmuRestData();
      const poller = createLmuRestPoller({
        data,
        transport: () => new Promise((resolve) => answers.push(resolve)),
        tasks: [burstTask],
      });
      poller.setActive(true);
      return { poller, data, answers };
    };

    it('drops the old answer, even when nothing answers after it', async () => {
      const { poller, data, answers } = setupHeld();
      poller.burst('burst', { delayMs: 0 });
      await advance(0);
      expect(answers).toHaveLength(1);

      // Another event, while the last one's request is out.
      poller.burst('burst', { delayMs: 0, rereadBody: true });
      await advance(0);
      answers[0](ok('{"codes":{"OLD":"FR"}}'));
      await advance(0);
      expect(data.session.nationalities).toBeUndefined();
      expect(answers).toHaveLength(2);

      for (let i = 1; i < answers.length; i += 1) {
        answers[i](fail('timeout'));
        await advance(BURST_INTERVAL_MS);
      }
      expect(answers.length).toBeGreaterThan(5);
      expect(data.session.nationalities).toBeUndefined();
    });

    it('reads the new answer, and keeps the delay the burst asked for', async () => {
      const { poller, data, answers } = setupHeld();
      poller.burst('burst', { delayMs: 0 });
      await advance(0);

      poller.burst('burst', { delayMs: 1000, rereadBody: true });
      answers[0](ok('{"codes":{"OLD":"FR"}}'));
      await advance(999);
      expect(answers).toHaveLength(1);
      await advance(1);
      expect(answers).toHaveLength(2);

      answers[1](ok('{"codes":{"NEW":"DE"}}'));
      await advance(0);
      expect(data.session.nationalities).toEqual({ NEW: 'DE' });
    });
  });
});

describe('createLmuRestPoller and a report that compares', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('hands a report what its output parsed last', async () => {
    const report = vi.fn<
      (value: unknown, previous: unknown) => string | undefined
    >(() => undefined);
    const comparingTask: LmuRestTask = {
      ...repeatTask,
      outputs: [{ ...repeatTask.outputs[0], report }],
    };
    let total = 7;
    const { transport } = makeTransport(() => ok(`{"total":${total}}`));
    const poller = createLmuRestPoller({
      data: createLmuRestData(),
      transport,
      tasks: [comparingTask],
    });

    poller.setActive(true);
    await advance(0);
    total = 8;
    await advance(BASE_MS);

    expect(report.mock.calls).toEqual([
      [7, undefined],
      [8, 7],
    ]);

    // A new activation starts the history over.
    poller.setActive(false);
    poller.setActive(true);
    await advance(0);
    expect(report).toHaveBeenLastCalledWith(8, undefined);
  });
});

describe('createLmuRestPoller and a failure that is an answer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** GetGameState: a 404 says "not in a game", and polling goes on. */
  const stateTask: LmuRestTask = {
    id: 'state',
    path: '/rest/sessions/GetGameState',
    mode: 'repeat',
    baseIntervalMs: BASE_MS,
    maxIntervalMs: BASE_MS,
    optional: true,
    answerFailure: (data, failure) => {
      if (failure.status !== 404) return false;
      data.gameState = 'notInGame';
      return true;
    },
    outputs: [
      {
        id: 'gameState',
        target: 'telemetry',
        parse: (payload) =>
          typeof payload === 'object' && payload !== null
            ? (payload as { MultiStintState?: string }).MultiStintState ===
              'DRIVING'
              ? 'driving'
              : undefined
            : undefined,
        apply: (data, value) => {
          data.gameState = value as 'driving';
        },
        clear: (data) => {
          data.gameState = undefined;
        },
      },
    ],
  };

  it('reads it, keeps polling at the base rate, and reports nothing absent', async () => {
    let answer: LmuRestResponse = ok('{"MultiStintState":"DRIVING"}');
    const logger = { info: vi.fn(), warn: vi.fn() };
    const { transport, calls } = makeTransport(() => answer);
    const data = createLmuRestData();
    const poller = createLmuRestPoller({
      data,
      transport,
      logger,
      tasks: [stateTask],
    });

    poller.setActive(true);
    await advance(0);
    expect(data.gameState).toBe('driving');

    answer = { ok: false, reason: 'status', status: 404, body: '' };
    await advance(BASE_MS);
    expect(data.gameState).toBe('notInGame');

    const before = calls.length;
    await advance(BASE_MS * 10);
    expect(calls.length - before).toBe(10);
    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('reads the same body again once the failure has passed', async () => {
    // The hash would otherwise skip it as unchanged, leaving the failure's
    // reading in place after the sim was back in the car.
    let answer: LmuRestResponse = ok('{"MultiStintState":"DRIVING"}');
    const { transport } = makeTransport(() => answer);
    const data = createLmuRestData();
    const poller = createLmuRestPoller({
      data,
      transport,
      tasks: [stateTask],
    });

    poller.setActive(true);
    await advance(0);
    answer = { ok: false, reason: 'status', status: 404 };
    await advance(BASE_MS);
    expect(data.gameState).toBe('notInGame');

    answer = ok('{"MultiStintState":"DRIVING"}');
    await advance(BASE_MS);
    expect(data.gameState).toBe('driving');
  });

  it('falls back to clearing on a failure that is not an answer', async () => {
    let answer: LmuRestResponse = ok('{"MultiStintState":"DRIVING"}');
    const { transport } = makeTransport(() => answer);
    const data = createLmuRestData();
    const poller = createLmuRestPoller({
      data,
      transport,
      tasks: [stateTask],
    });

    poller.setActive(true);
    await advance(0);
    answer = fail('timeout');
    await advance(BASE_MS);

    expect(data.gameState).toBeUndefined();
  });

  it('does not take a refusal after an answer for an absent API', async () => {
    // The 404 drops the task's hash so the next body is read afresh. Read off
    // that hash, one reset socket -- which the transport reports as refused
    // -- latched every task off as if there were no API at all.
    let answer: LmuRestResponse = {
      ok: false,
      reason: 'status',
      status: 404,
      body: '',
    };
    const logger = { info: vi.fn(), warn: vi.fn() };
    const { transport, calls } = makeTransport((path) =>
      path === stateTask.path ? answer : ok('{"total":30}')
    );
    const data = createLmuRestData();
    const poller = createLmuRestPoller({
      data,
      transport,
      logger,
      tasks: [stateTask, repeatTask],
    });

    poller.setActive(true);
    await advance(0);
    expect(data.gameState).toBe('notInGame');

    answer = fail('refused');
    await advance(BASE_MS);
    const estimates = calls.filter((path) => path === repeatTask.path).length;
    await advance(BASE_MS * 10);

    expect(logger.info).not.toHaveBeenCalledWith(
      expect.stringContaining('No REST API')
    );
    // The other task polls on, and the state goes through the optional path.
    expect(
      calls.filter((path) => path === repeatTask.path).length
    ).toBeGreaterThan(estimates);
    expect(data.gameState).toBeUndefined();
  });

  it('holds the last answer through the misses it is allowed', async () => {
    let answer: LmuRestResponse = ok('{"MultiStintState":"DRIVING"}');
    const logger = { info: vi.fn(), warn: vi.fn() };
    const { transport } = makeTransport(() => answer);
    const data = createLmuRestData();
    const poller = createLmuRestPoller({
      data,
      transport,
      logger,
      tasks: [{ ...stateTask, clearAfterFailures: 3 }],
    });

    poller.setActive(true);
    await advance(0);
    answer = fail('timeout');
    await advance(BASE_MS);
    await advance(BASE_MS);
    expect(data.gameState).toBe('driving');
    expect(logger.info).not.toHaveBeenCalled();

    await advance(BASE_MS);
    expect(data.gameState).toBeUndefined();
    expect(logger.info).toHaveBeenCalledTimes(1);

    // An answer starts the count over.
    answer = ok('{"MultiStintState":"DRIVING"}');
    await advance(BASE_MS);
    answer = fail('timeout');
    await advance(BASE_MS);
    expect(data.gameState).toBe('driving');
  });

  it('hands the outputs a body that is not JSON, as nothing', async () => {
    // So GetGameState drops the last state rather than holding it through an
    // answer it cannot read.
    const gameState = LMU_REST_TASKS.find((task) => task.id === 'game-state');
    if (!gameState) throw new Error('no game-state task');
    let answer: LmuRestResponse = ok('{"MultiStintState":"DRIVING"}');
    const logger = { info: vi.fn(), warn: vi.fn() };
    const { transport } = makeTransport(() => answer);
    const data = createLmuRestData();
    const poller = createLmuRestPoller({
      data,
      transport,
      logger,
      tasks: [gameState],
    });

    poller.setActive(true);
    await advance(0);
    expect(data.gameState).toBe('driving');

    answer = ok('<html>loading</html>');
    await advance(BASE_MS);
    expect(data.gameState).toBeUndefined();
    expect(logger.info).toHaveBeenCalledWith(
      '[lmuRest] Unrecognised GetGameState answer that is not JSON; ' +
        'reading in-car and in-session from shared memory'
    );
  });
});
