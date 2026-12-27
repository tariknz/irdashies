export interface BeforeQuitEvent {
  preventDefault(): void;
}

interface ShutdownCoordinatorOptions {
  prepareToQuit(): void;
  shutdown(): Promise<void>;
  credentialDrain?: {
    stop(): Promise<void> | undefined;
    timeoutMs: number;
  };
  quit(): void;
  reportFailure(error: unknown): void;
  timeoutMs: number;
}

type ShutdownState = 'idle' | 'running' | 'complete';

/**
 * Creates an Electron before-quit handler that waits for asynchronous cleanup
 * exactly once, then allows the follow-up quit event to proceed.
 */
export function createBeforeQuitHandler({
  prepareToQuit,
  shutdown,
  credentialDrain,
  quit,
  reportFailure,
  timeoutMs,
}: ShutdownCoordinatorOptions): (event: BeforeQuitEvent) => void {
  let state: ShutdownState = 'idle';

  async function drain(stop: () => Promise<void> | undefined, limit: number) {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const work = stop();
      if (!work) return;
      const deadline = new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(
          () => reject(new Error('Shutdown timed out')),
          limit
        );
      });
      await Promise.race([work, deadline]);
    } catch (error) {
      reportFailure(error);
    } finally {
      clearTimeout(timeout);
    }
  }

  return (event) => {
    prepareToQuit();
    if (state === 'complete') return;

    event.preventDefault();
    if (state === 'running') return;
    state = 'running';

    // An unrelated flush failure or timeout must not interrupt token rotation.
    void Promise.all([
      credentialDrain && drain(credentialDrain.stop, credentialDrain.timeoutMs),
      drain(shutdown, timeoutMs),
    ]).finally(() => {
      state = 'complete';
      quit();
    });
  };
}

// Start existing saves immediately so a stalled rebuild cannot consume the
// quit deadline. A merge may queue more saves, so drain again once it settles.
// Explicit flushes use createDebouncedWrite.write, which skips paused writers
// and clears dirty before starting I/O. A save scheduled
// during that write stays dirty for the next flush, even after it succeeds.
export async function flushReplayArchives(
  rebuild: Promise<void> | undefined,
  drains: readonly (() => Promise<void>)[]
): Promise<void> {
  // Keep each pass as a separate result. A failed first write still needs
  // a second pass after the merge, and neither error should hide the other.
  const writes: Promise<void>[] = [];
  const flush = async (drain: () => Promise<void>): Promise<void> => drain();
  for (const drain of drains) {
    const initial = flush(drain);
    writes.push(initial);
    if (rebuild !== undefined)
      writes.push(Promise.allSettled([initial, rebuild]).then(() => drain()));
  }
  await waitForShutdownWrites([rebuild, ...writes]);
}

/** Defer failure reporting until independent saves settle or the quit deadline wins. */
export async function waitForShutdownWrites(
  writes: readonly (Promise<unknown> | undefined)[]
): Promise<void> {
  const results = await Promise.allSettled(writes);
  const failures = results.filter((result) => result.status === 'rejected');
  if (failures.length === 1) throw failures[0].reason;
  if (failures.length > 1)
    throw new AggregateError(
      failures.map(({ reason }) => reason),
      'Multiple shutdown writes failed'
    );
}
