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
