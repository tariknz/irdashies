import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChannelBus } from './channelBus';
import { setupPitLaneRuntime } from './pitLaneRuntime';

const events = new EventEmitter();
const listen = (event: string) => (callback: () => void) => {
  events.on(event, callback);
  return () => events.off(event, callback);
};
const isMock = vi.fn(() => false);
vi.mock('./iracingSdk/setup', () => ({
  getCurrentBridge: () => ({
    onSessionData: listen('session'),
    onTelemetry: listen('frame'),
  }),
  onBridgeChanged: (cb: () => void) => listen('source')(cb),
  onMockSourceChanged: (cb: () => void) => listen('mock')(cb),
  getSessionLifecycle: () => ({ onDisconnect: listen('disconnect') }),
  getIsMockSource: () => isMock(),
}));
const bridge = {
  onSession: vi.fn(),
  onFrame: vi.fn(),
  resetLearning: vi.fn(),
  refreshCalibrations: vi.fn(async () => undefined),
  drain: vi.fn(async (): Promise<void> => undefined),
};
const flush = vi.fn();
vi.mock('./pitLaneBridge', () => ({ setupPitLaneBridge: () => bridge }));
vi.mock('../storage/pitLaneData', () => ({
  flushPitLaneDataOnShutdown: () => flush(),
}));

function setup() {
  const bus = new ChannelBus();
  const replay = { isReplayFile: vi.fn(() => false) };
  const metrics = { markStart: vi.fn(), markEnd: vi.fn() };
  const runtime = setupPitLaneRuntime(
    { getLatestSessionData: vi.fn(), getRunningState: vi.fn() },
    bus,
    replay,
    metrics
  );
  const subscribe = (id: number) =>
    bus.subscribe(
      { id, isDestroyed: () => false, isVisible: () => true, send: vi.fn() },
      'pit-lane.reset'
    );
  return { bus, replay, metrics, runtime, subscribe };
}

afterEach(() => {
  events.removeAllListeners();
  vi.resetAllMocks();
});

describe('pit lane runtime', () => {
  it('observes each frame once across windows and resets when the last one leaves', () => {
    const { bus, subscribe, metrics } = setup();
    events.emit('session', {});
    events.emit('frame', {});
    expect(metrics.markStart).not.toHaveBeenCalled();
    subscribe(1);
    subscribe(2);
    events.emit('frame', {});
    bus.removeRenderer(1);
    expect(bridge.resetLearning).not.toHaveBeenCalled();
    events.emit('frame', {});
    bus.removeRenderer(2);
    events.emit('frame', {});
    expect(bridge.resetLearning).toHaveBeenCalledOnce();
    expect(bridge.onFrame).toHaveBeenCalledTimes(2);
    expect(metrics.markEnd).toHaveBeenCalledTimes(2);
  });

  it('waits for a live session after disconnect, replay or demo mode', () => {
    const { subscribe, replay } = setup();
    subscribe(1);
    events.emit('session', {});
    events.emit('disconnect');
    events.emit('frame', {});
    replay.isReplayFile.mockReturnValue(true);
    events.emit('session', {});
    events.emit('frame', {});
    replay.isReplayFile.mockReturnValue(false);
    isMock.mockReturnValue(true);
    events.emit('mock');
    events.emit('source');
    events.emit('session', {});
    events.emit('frame', {});
    isMock.mockReturnValue(false);
    events.emit('mock');
    events.emit('source');
    events.emit('frame', {});
    expect(bridge.refreshCalibrations).toHaveBeenCalledTimes(2);
    expect(bridge.onFrame).not.toHaveBeenCalled();
    events.emit('session', {});
    events.emit('frame', {});
    expect(bridge.onFrame).toHaveBeenCalledOnce();
  });

  it('detaches all inputs before draining confirmations and flushing storage', async () => {
    const { runtime, subscribe, bus } = setup();
    subscribe(1);
    runtime.dispose();
    expect(events.eventNames()).toEqual([]);
    bus.removeRenderer(1);
    expect(bridge.resetLearning).not.toHaveBeenCalled();
    const pending = Promise.withResolvers<undefined>();
    bridge.drain.mockReturnValueOnce(pending.promise);
    const done = runtime.flush();
    expect(flush).not.toHaveBeenCalled();
    pending.resolve(undefined);
    await done;
    expect(flush).toHaveBeenCalledOnce();
  });
});
