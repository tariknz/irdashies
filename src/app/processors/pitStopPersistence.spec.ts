import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PitStopRecord } from '@irdashies/types';
import { createPitStopPersistence } from './pitStopPersistence';

const liveKey = { subSessionId: 1, sessionNum: 2 };
const archive = { stops: [] as PitStopRecord[] };

const setup = () => {
  let finishLoad: () => void = () => undefined;
  let holdLoad = false;
  const store = {
    load: vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finishLoad = () => resolve(true);
          if (!holdLoad) resolve(true);
        })
    ),
    get: vi.fn(() => null),
    save: vi.fn(),
  };
  let mock = false;
  const persistence = createPitStopPersistence(
    () => store,
    () => mock
  );
  const switchSource = (isMock: boolean) => {
    mock = isMock;
    persistence.sourceChanged(isMock);
  };
  return {
    store,
    persistence,
    switchSource,
    holdLoads: () => {
      holdLoad = true;
    },
    finishLoad: () => finishLoad(),
  };
};

describe('createPitStopPersistence', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('saves the stops of a live session whose load was pending at the switch to demo', async () => {
    const { store, persistence, switchSource, holdLoads, finishLoad } = setup();
    holdLoads();
    const load = persistence.load(liveKey);
    switchSource(true);
    finishLoad();
    await load;
    persistence.save(liveKey, archive);
    expect(store.save).toHaveBeenCalledWith(liveKey, archive);
    persistence.save(liveKey, archive);
    expect(store.save).toHaveBeenCalledOnce();
  });

  it('ends that grace once the load has settled, even without a save', async () => {
    const { store, persistence, switchSource, holdLoads, finishLoad } = setup();
    holdLoads();
    const load = persistence.load(liveKey);
    switchSource(true);
    finishLoad();
    await load;
    await vi.runAllTimersAsync();
    persistence.save(liveKey, archive);
    expect(store.save).not.toHaveBeenCalled();
  });

  it('never writes demo stops under a key a live session loaded first', async () => {
    const { store, persistence, switchSource } = setup();
    await persistence.load(liveKey);
    switchSource(true);
    persistence.save(liveKey, archive);
    switchSource(false);
    persistence.save(liveKey, archive);
    expect(store.save).not.toHaveBeenCalled();
    await persistence.load(liveKey);
    persistence.save(liveKey, archive);
    expect(store.save).toHaveBeenCalledOnce();
  });

  it('keeps a session bound in Demo Mode blocked after the source returns to live', async () => {
    const { store, persistence, switchSource } = setup();
    switchSource(true);
    await persistence.load(liveKey);
    switchSource(false);
    persistence.save(liveKey, archive);
    expect(store.save).not.toHaveBeenCalled();
  });

  it('keeps a pending live load live when the source returns before it settles', async () => {
    const { store, persistence, switchSource, holdLoads, finishLoad } = setup();
    holdLoads();
    const load = persistence.load(liveKey);
    switchSource(true);
    switchSource(false);
    finishLoad();
    await load;
    await vi.runAllTimersAsync();
    persistence.save(liveKey, archive);
    persistence.save(liveKey, archive);
    expect(store.save).toHaveBeenCalledTimes(2);
  });

  it('never reads or saves a session bound under the demo', async () => {
    const { store, persistence, switchSource } = setup();
    switchSource(true);
    expect(await persistence.load(liveKey)).toBeNull();
    persistence.save(liveKey, archive);
    expect(store.load).not.toHaveBeenCalled();
    expect(store.save).not.toHaveBeenCalled();
  });

  it('follows the running source for a session it never bound', () => {
    const { store, persistence, switchSource } = setup();
    switchSource(true);
    persistence.save(liveKey, archive);
    expect(store.save).not.toHaveBeenCalled();
    switchSource(false);
    persistence.save(liveKey, archive);
    expect(store.save).toHaveBeenCalledOnce();
  });
});
