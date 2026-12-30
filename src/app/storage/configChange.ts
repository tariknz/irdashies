// Profile mutations can issue several writes through synchronous helpers.
// Collect their persistence promises only during the synchronous call stack.
// Restore the caller's scope before yielding to another IPC request.
let pending: Set<Promise<void>> | undefined;

export function queueConfigChange(persist: () => Promise<void>): boolean {
  if (!pending) return false;
  pending.add(persist());
  return true;
}

export function saveConfigChange<T>(mutate: () => T): Promise<T> {
  const parent = pending;
  const writes = new Set<Promise<void>>();
  pending = writes;
  let result: T;
  try {
    result = mutate();
  } catch (error) {
    void Promise.allSettled(writes);
    throw error;
  } finally {
    pending = parent;
  }
  return Promise.all(writes).then(() => result);
}
