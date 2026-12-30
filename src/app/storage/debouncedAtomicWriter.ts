import { writeFileAtomically } from './atomicFile';

export function createDebouncedWrite(
  delayMs: number,
  save: () => Promise<void>,
  onError: (error: unknown) => void
) {
  let dirty = false;
  let timer: NodeJS.Timeout | undefined;
  let ready = false;
  let paused = false;
  let inFlight: Promise<void> | undefined;

  const write = (): Promise<void> => {
    if (inFlight) return inFlight;
    if (!dirty || paused) return Promise.resolve();
    dirty = false;
    const operation = (async () => {
      try {
        await save();
      } catch (error) {
        dirty = true;
        onError(error);
      }
    })();
    const tracked = operation.finally(() => {
      if (inFlight === tracked) inFlight = undefined;
      if (ready) {
        ready = false;
        void write();
      }
    });
    inFlight = tracked;
    return tracked;
  };

  const schedule = () => {
    dirty = true;
    if (paused) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      if (inFlight) ready = true;
      else void write();
    }, delayMs);
  };
  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
    ready = false;
    return inFlight ?? Promise.resolve();
  };

  return {
    isDirty: () => dirty,
    schedule,
    cancel,
    pause() {
      paused = true;
      return cancel();
    },
    resume() {
      paused = false;
      if (dirty) schedule();
    },
    async flush() {
      if (timer) clearTimeout(timer);
      timer = undefined;
      ready = false;
      while (inFlight) await inFlight;
      // Retry failed data once on shutdown, never in a repeating timer.
      await write();
    },
  };
}

export function createDebouncedAtomicWriter(options: {
  filePath: string;
  serialize(): string | Promise<Uint8Array>;
  onSuccess(): void;
  onError(error: unknown): void;
}) {
  return createDebouncedWrite(
    250,
    async () => {
      const payload = options.serialize();
      await writeFileAtomically(
        options.filePath,
        typeof payload === 'string' ? payload : await payload
      );
      options.onSuccess();
    },
    options.onError
  );
}
