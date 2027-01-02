import { createDebouncedWrite } from './storage/debouncedAtomicWriter';
import { describe, expect, it, vi } from 'vitest';
import {
  createBeforeQuitHandler,
  flushReplayArchives,
  waitForShutdownWrites,
} from './shutdownCoordinator';

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));

function createHarness(shutdown: () => Promise<void>, timeoutMs = 5_000) {
  const prepareToQuit = vi.fn();
  const quit = vi.fn();
  const reportFailure = vi.fn();
  const preventDefault = vi.fn();
  const handler = createBeforeQuitHandler({
    prepareToQuit,
    shutdown,
    quit,
    reportFailure,
    timeoutMs,
  });

  return {
    handler,
    event: { preventDefault },
    prepareToQuit,
    quit,
    reportFailure,
    preventDefault,
  };
}

describe('createBeforeQuitHandler', () => {
  it('waits for shutdown and lets the follow-up quit proceed', async () => {
    let finishShutdown: (() => void) | undefined;
    const shutdown = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishShutdown = resolve;
        })
    );
    const harness = createHarness(shutdown);

    harness.handler(harness.event);

    expect(harness.preventDefault).toHaveBeenCalledOnce();
    expect(shutdown).toHaveBeenCalledOnce();
    expect(harness.quit).not.toHaveBeenCalled();

    finishShutdown?.();
    await flushPromises();

    expect(harness.quit).toHaveBeenCalledOnce();
    harness.preventDefault.mockClear();
    harness.handler(harness.event);
    expect(harness.preventDefault).not.toHaveBeenCalled();
  });

  it('runs shutdown only once when quit is requested repeatedly', () => {
    const shutdown = vi.fn(() => new Promise<void>(() => undefined));
    const harness = createHarness(shutdown);

    harness.handler(harness.event);
    harness.handler(harness.event);

    expect(shutdown).toHaveBeenCalledOnce();
    expect(harness.preventDefault).toHaveBeenCalledTimes(2);
  });

  it('reports a shutdown failure and continues quitting', async () => {
    const error = new Error('flush failed');
    const harness = createHarness(() => Promise.reject(error));

    harness.handler(harness.event);
    await flushPromises();

    expect(harness.reportFailure).toHaveBeenCalledWith(error);
    expect(harness.quit).toHaveBeenCalledOnce();
  });

  it('continues quitting when shutdown exceeds its deadline', async () => {
    vi.useFakeTimers();
    const harness = createHarness(
      () => new Promise<void>(() => undefined),
      100
    );

    harness.handler(harness.event);
    await vi.advanceTimersByTimeAsync(100);

    expect(harness.reportFailure).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Shutdown timed out' })
    );
    expect(harness.quit).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it('bounds the credential drain independently even when another flush fails immediately', async () => {
    vi.useFakeTimers();
    try {
      const quit = vi.fn();
      const reportFailure = vi.fn();
      const stop = vi.fn(() => new Promise<void>(() => undefined));
      const handler = createBeforeQuitHandler({
        prepareToQuit: vi.fn(),
        shutdown: async () => {
          throw Error('flush failed');
        },
        timeoutMs: 100,
        credentialDrain: { stop, timeoutMs: 300 },
        quit,
        reportFailure,
      });
      handler({ preventDefault: vi.fn() });
      handler({ preventDefault: vi.fn() });
      await vi.advanceTimersByTimeAsync(299);
      expect(reportFailure).toHaveBeenCalledOnce();
      expect(stop).toHaveBeenCalledOnce();
      expect(quit).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(reportFailure).toHaveBeenCalledTimes(2);
      expect(quit).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});

it('drains pending saves immediately and late saves after a failed merge', async () => {
  const merge = Promise.withResolvers<undefined>();
  const drains = [vi.fn(), vi.fn()];
  const incidents = vi.fn();
  const shutdown = flushReplayArchives(merge.promise, [...drains, incidents]);
  await flushPromises();
  for (const drain of drains) expect(drain).toHaveBeenCalledOnce();
  expect(incidents).toHaveBeenCalledTimes(1);
  merge.reject(new Error('merge failed'));
  await expect(shutdown).rejects.toThrow('merge failed');
  expect(incidents).toHaveBeenCalledTimes(2);
  for (const drain of drains) expect(drain).toHaveBeenCalledTimes(2);
});

it.each(['during', 'after'])(
  'persists a save queued %s the initial shutdown flush',
  async (when) => {
    const merge = Promise.withResolvers<undefined>();
    const first = Promise.withResolvers<undefined>();
    const save = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(undefined);
    const writer = createDebouncedWrite(1000, save, vi.fn());
    writer.schedule();
    const shutdown = flushReplayArchives(merge.promise, [writer.flush]);
    if (when === 'after') {
      first.resolve(undefined);
      await flushPromises();
    }
    expect(save).toHaveBeenCalledOnce();
    writer.schedule();
    expect(writer.isDirty()).toBe(true);
    if (when === 'during') first.resolve(undefined);
    merge.resolve(undefined);
    await shutdown;
    expect(save).toHaveBeenCalledTimes(2);
    expect(writer.isDirty()).toBe(false);
  }
);

it('defers a paused archive write until the merge resumes its writer', async () => {
  const save = vi.fn().mockResolvedValue(undefined);
  const writer = createDebouncedWrite(1000, save, vi.fn());
  await writer.pause();
  writer.schedule();
  const merge = Promise.withResolvers<undefined>();
  const incidents = Promise.withResolvers<undefined>();
  const shutdown = flushReplayArchives(merge.promise, [
    writer.flush,
    (): Promise<undefined> => incidents.promise,
  ]);
  await flushPromises();
  expect(save).not.toHaveBeenCalled();
  expect(writer.isDirty()).toBe(true);
  writer.resume();
  merge.resolve(undefined);
  await flushPromises();
  expect(save).toHaveBeenCalledOnce();
  incidents.resolve(undefined);
  await shutdown;
});

it('waits for other saves before reporting a replay failure and quitting', async (): Promise<void> => {
  const settings = Promise.withResolvers<undefined>();
  const failure = new Error('lap history write failed');
  const harness = createHarness(async (): Promise<void> => {
    const archives = flushReplayArchives(Promise.reject(failure), []);
    await waitForShutdownWrites([archives, settings.promise]);
  });
  harness.handler(harness.event);
  await flushPromises();
  const quitWhileSaving = harness.quit.mock.calls.length;
  settings.resolve(undefined);
  await flushPromises();
  expect(quitWhileSaving).toBe(0);
  expect(harness.reportFailure).toHaveBeenCalledExactlyOnceWith(failure);
  expect(harness.quit).toHaveBeenCalledOnce();
});

it('reports both rebuild and archive failures after draining', async (): Promise<void> => {
  const merge = new Error('merge failed');
  const archive = new Error('archive failed');
  const shutdown = flushReplayArchives(Promise.reject(merge), [
    vi.fn().mockRejectedValueOnce(archive).mockResolvedValue(undefined),
  ]);
  await expect(shutdown).rejects.toMatchObject({ errors: [merge, archive] });
});

it('preserves both failures if the same writer rejects both passes', async (): Promise<void> => {
  const first = new Error('initial flush failed');
  const second = new Error('final flush failed');
  const drain = vi
    .fn()
    .mockRejectedValueOnce(first)
    .mockRejectedValueOnce(second);
  await expect(
    flushReplayArchives(Promise.resolve(), [drain])
  ).rejects.toMatchObject({
    errors: [first, second],
  });
});
