import { describe, expect, it, vi } from 'vitest';
import type { PitStopRecord } from '@irdashies/types';
import { createPitStopPersistence } from './pitStopPersistence';

const liveKey = { subSessionId: 1, sessionNum: 2 };
const demoKey = { subSessionId: 9, sessionNum: 2 };
const stops = [] as PitStopRecord[];

const setup = () => {
  const store = {
    load: vi.fn(async () => undefined),
    get: vi.fn(() => null),
    save: vi.fn(),
  };
  let mock = false;
  const persistence = createPitStopPersistence(
    () => store,
    () => mock
  );
  return {
    store,
    persistence,
    setMock: (value: boolean) => {
      mock = value;
    },
  };
};

describe('createPitStopPersistence', () => {
  it('saves a live session bound before the source turned to demo', async () => {
    const { store, persistence, setMock } = setup();
    await persistence.load(liveKey);
    setMock(true);
    persistence.save(liveKey, stops);
    expect(store.save).toHaveBeenCalledWith(liveKey, stops);
  });

  it('never reads or saves a session bound under the demo', async () => {
    const { store, persistence, setMock } = setup();
    setMock(true);
    expect(await persistence.load(demoKey)).toBeNull();
    setMock(false);
    persistence.save(demoKey, stops);
    expect(store.load).not.toHaveBeenCalled();
    expect(store.save).not.toHaveBeenCalled();
  });

  it('follows the running source for a session it never bound', () => {
    const { store, persistence, setMock } = setup();
    setMock(true);
    persistence.save(liveKey, stops);
    expect(store.save).not.toHaveBeenCalled();
    setMock(false);
    persistence.save(liveKey, stops);
    expect(store.save).toHaveBeenCalledOnce();
  });
});
