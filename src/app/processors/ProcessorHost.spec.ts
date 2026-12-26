import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type {
  ChannelPayloads,
  Session,
  SessionLifecycleEvent,
  Telemetry,
} from '@irdashies/types';
import { CHANNEL_DELIVERY, ChannelBus } from '../bridge/channelBridge';
import { createSessionLifecycle } from '../sessionLifecycle';
import { StandingsProcessor } from './StandingsProcessor';
import type { TelemetryProcessor } from './TelemetryProcessor';
import {
  iracingFrameClock,
  sessionSecondsFrameClock,
  takeTick,
  ProcessorHost,
  type ProcessorChannel,
  type ProcessorDefinition,
} from './ProcessorHost';

const metrics = () => ({ markStart: vi.fn(), markEnd: vi.fn() });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const target = (id: number, isVisible: () => boolean = () => true) => ({
  id,
  isDestroyed: () => false,
  isVisible,
  send: vi.fn(),
});

interface FakeProcessor<K extends ProcessorChannel> extends TelemetryProcessor<
  ChannelPayloads[K],
  K
> {
  init: Mock<(session: Session) => void>;
  onFrame: Mock<(frame: Telemetry) => void>;
  onLifecycle: Mock<(event: SessionLifecycleEvent) => void>;
}

const fakeProcessor = <K extends ProcessorChannel>(
  channel: K,
  tickRateHz: number | 'event',
  update?: (state: { version: number }) => void
): FakeProcessor<K> => {
  const state = { version: 0 };
  return {
    channel,
    tickRateHz,
    init: vi.fn<(session: Session) => void>(),
    onFrame: vi.fn<(frame: Telemetry) => void>(() => update?.(state)),
    onLifecycle: vi.fn<(event: SessionLifecycleEvent) => void>((event) => {
      if (event.type !== 'enter') state.version += 1;
    }),
    snapshot: () =>
      ({ version: state.version }) as unknown as ChannelPayloads[K],
  };
};

const definition = <K extends ProcessorChannel>(
  channel: K,
  create: () => TelemetryProcessor<ChannelPayloads[K], K>,
  dependencies?: readonly ProcessorChannel[],
  retainWhenInactive = false
): ProcessorDefinition<K> => ({
  channel,
  dependencies,
  retainWhenInactive,
  metricsPrefix: channel,
  create,
});

describe('ProcessorHost', () => {
  it('records only the required channels during a live race without widgets', () => {
    const bus = new ChannelBus();
    const pit = fakeProcessor('pit-stop-estimate.snapshot', 10);
    const lap = fakeProcessor('reference-laps.snapshot', 60);
    const fuel = fakeProcessor('fuel.projection', 10);
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      definitions: [
        definition(lap.channel, () => lap),
        definition(fuel.channel, () => fuel),
        {
          ...definition(pit.channel, () => pit, [lap.channel, fuel.channel]),
          sessionRecorder: {
            when: (_, num) => num === 1,
            dependencies: [lap.channel],
          },
        },
      ],
    });
    const tick = (t: number) =>
      host.onFrame({ SessionTick: { value: [t] } } as Telemetry, true);
    host.enterSession(false);
    host.onSession({} as Session, 0);
    tick(1);
    expect(pit.onFrame).not.toHaveBeenCalled();
    host.onSession({} as Session, 1);
    tick(12);
    expect(lap.onFrame).toHaveBeenCalledOnce();
    expect(pit.onFrame).toHaveBeenCalledOnce();
    expect(fuel.init).not.toHaveBeenCalled();
    host.onSession({} as Session, 2);
    tick(24);
    host.enterSession(true);
    host.onSession({} as Session, 1);
    tick(36);
    expect(pit.onFrame).toHaveBeenCalledOnce();
    expect(lap.onFrame).toHaveBeenCalledOnce();
    host.dispose();
    bus.dispose();
  });

  it('keeps a local validation recorder and its dependencies running without an overlay', () => {
    const bus = new ChannelBus();
    const pit = fakeProcessor('pit-stop-estimate.snapshot', 10);
    const lap = fakeProcessor('reference-laps.snapshot', 10);
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      definitions: [
        definition(lap.channel, () => lap),
        {
          ...definition(pit.channel, () => pit, [lap.channel]),
          recordWithoutSubscribers: true,
        },
      ],
    });
    host.onFrame({ SessionTick: { value: [1] } } as Telemetry, true);
    expect(lap.onFrame).toHaveBeenCalledOnce();
    expect(pit.onFrame).toHaveBeenCalledOnce();
    expect(bus.subscriberCount(pit.channel)).toBe(0);
    host.dispose();
    bus.dispose();
  });

  it.each(['lap-trace.sample', 'driver-controls.snapshot'] as const)(
    'delivers every changed %s sample when several SDK ticks arrive together',
    (channel) => {
      const bus = new ChannelBus({ now: () => 0 });
      const renderer = target(1);
      bus.subscribe(renderer, channel, 60);
      const sample = <K extends ProcessorChannel>(name: K) =>
        definition(name, () =>
          fakeProcessor(name, 60, (state) => state.version++)
        );
      const host = new ProcessorHost({
        bus,
        metrics: metrics(),
        definitions: [
          sample('lap-trace.sample'),
          sample('driver-controls.snapshot'),
        ],
      });
      renderer.send.mockClear();
      for (const tick of [100, 101, 102, 103]) {
        host.onFrame({ SessionTick: { value: [tick] } } as Telemetry, true);
      }
      expect(renderer.send.mock.calls.map((call) => call[2].version)).toEqual([
        1, 2, 3, 4,
      ]);
      host.dispose();
    }
  );

  it('runs benchmark processors without renderer subscribers when forced', () => {
    vi.stubEnv('PERF_FORCE_PROCESSOR_DEMAND', '1');
    const bus = new ChannelBus();
    const processor = fakeProcessor('standings.snapshot', 5);
    let now = 0;
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      frameClock: () => now,
      definitions: [definition('standings.snapshot', () => processor)],
    });

    now = 0.2;
    host.onFrame({} as Telemetry);

    expect(processor.onFrame).toHaveBeenCalledTimes(1);
    expect(
      bus.metricsSnapshot().channelPublications['standings.snapshot']
    ).toBeGreaterThan(0);
  });

  it('enforces numeric processor cadence using an injected frame clock', () => {
    const bus = new ChannelBus();
    bus.subscribe(target(1), 'standings.snapshot');
    const processor = fakeProcessor('standings.snapshot', 5, (state) => {
      state.version += 1;
    });
    let now = 0;
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      frameClock: () => now,
      definitions: [definition('standings.snapshot', () => processor)],
    });
    const frame = {} as Telemetry;

    for (const time of [0, 0.1, 0.199, 0.2, 0.4]) {
      now = time;
      host.onFrame(frame);
    }

    expect(processor.onFrame).toHaveBeenCalledTimes(3);
  });

  it('raises a processor cadence only for visible subscribers that request it', () => {
    const channel = 'relative-gaps.snapshot';
    const bus = new ChannelBus({ deliveryEnabled: false });
    const slow = target(1);
    const fast = { ...target(2), allowProcessorRateIncrease: true };
    const processor = fakeProcessor(channel, 5);
    bus.subscribe(slow, channel, 5);
    bus.subscribe(target(3), channel, 25);
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      definitions: [
        {
          ...definition(channel, () => processor),
          followSubscriberRate: true,
        },
      ],
    });
    let tick = 0;
    const runSecond = () => {
      processor.onFrame.mockClear();
      for (let frame = 0; frame < 60; frame++) {
        host.onFrame({ SessionTick: { value: [tick++] } } as Telemetry);
      }
      return processor.onFrame.mock.calls.length;
    };

    expect(runSecond()).toBe(5);
    bus.subscribe(fast, channel, 25);
    expect(runSecond()).toBe(25);
    bus.rendererBecameHidden(fast.id);
    expect(runSecond()).toBe(5);
    bus.rendererBecameVisible(fast.id);
    expect(runSecond()).toBe(25);
    bus.subscribe(fast, channel, 10);
    expect(runSecond()).toBe(10);
    bus.unsubscribe(fast.id, channel);
    expect(runSecond()).toBe(5);
    host.dispose();
  });

  it('anchors a changed cadence to the last processed frame', () => {
    const channel = 'relative-gaps.snapshot';
    const bus = new ChannelBus({ deliveryEnabled: false });
    const renderer = { ...target(1), allowProcessorRateIncrease: true };
    const processor = fakeProcessor(channel, 5);
    let now = 0;
    bus.subscribe(renderer, channel, 25);
    const host = new ProcessorHost({
      bus,
      frameClock: () => now,
      metrics: metrics(),
      definitions: [
        {
          ...definition(channel, () => processor),
          followSubscriberRate: true,
        },
      ],
    });
    const runAt = (time: number) => {
      now = time;
      host.onFrame({} as Telemetry);
    };

    runAt(0);
    bus.subscribe(renderer, channel, 5);
    runAt(0.01);
    bus.subscribe(renderer, channel, 25);
    runAt(0.02);
    expect(processor.onFrame).toHaveBeenCalledTimes(1);
    runAt(0.04);
    expect(processor.onFrame).toHaveBeenCalledTimes(2);
    host.dispose();
  });

  it('processes frames when the session clock is frozen', () => {
    const bus = new ChannelBus();
    bus.subscribe(target(14), 'track-state.snapshot');
    const processor = fakeProcessor('track-state.snapshot', 25, (state) => {
      state.version += 1;
    });
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      frameClock: () => 10,
      definitions: [definition('track-state.snapshot', () => processor)],
    });
    const frame = {} as Telemetry;

    host.onFrame(frame);
    host.onFrame(frame);

    expect(processor.onFrame).toHaveBeenCalledTimes(2);
  });

  it('uses elapsed runtime rather than slow simulation time for cadence', () => {
    vi.useFakeTimers({ now: 0 });
    const bus = new ChannelBus();
    bus.subscribe(target(15), 'track-state.snapshot');
    const processor = fakeProcessor('track-state.snapshot', 25, (state) => {
      state.version += 1;
    });
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      definitions: [definition('track-state.snapshot', () => processor)],
    });

    host.onFrame({
      SessionTime: { value: [10] },
      IsReplayPlaying: { value: [true] },
    } as unknown as Telemetry);
    vi.advanceTimersByTime(40);
    host.onFrame({
      SessionTime: { value: [10.01] },
      IsReplayPlaying: { value: [true] },
    } as unknown as Telemetry);

    expect(processor.onFrame).toHaveBeenCalledTimes(2);
  });

  it('checks event processors every frame and publishes only on a signal', () => {
    const bus = new ChannelBus();
    const publish = vi.spyOn(bus, 'publish');
    bus.subscribe(target(2), 'radio.snapshot');
    let frameCount = 0;
    const processor = fakeProcessor('radio.snapshot', 'event', (state) => {
      frameCount += 1;
      if (frameCount === 2) state.version += 1;
    });
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      definitions: [definition('radio.snapshot', () => processor)],
    });

    host.onFrame({} as Telemetry);
    host.onFrame({} as Telemetry);
    host.onFrame({} as Telemetry);

    expect(processor.onFrame).toHaveBeenCalledTimes(3);
    expect(publish).toHaveBeenCalledTimes(2);
  });

  it('isolates processor failures and balances performance sections', () => {
    const bus = new ChannelBus();
    bus.subscribe(target(3), 'radio.snapshot');
    bus.subscribe(target(4), 'sector-timing.snapshot');
    const failing = fakeProcessor('radio.snapshot', 'event');
    failing.onFrame.mockImplementation(() => {
      throw new Error('broken processor');
    });
    const healthy = fakeProcessor(
      'sector-timing.snapshot',
      'event',
      (state) => {
        state.version += 1;
      }
    );
    const performance = metrics();
    const logError = vi.fn();
    const host = new ProcessorHost({
      bus,
      metrics: performance,
      logError,
      definitions: [
        definition('radio.snapshot', () => failing),
        definition('sector-timing.snapshot', () => healthy),
      ],
    });

    host.onFrame({} as Telemetry);
    host.onFrame({} as Telemetry);

    expect(healthy.onFrame).toHaveBeenCalledTimes(2);
    expect(logError).toHaveBeenCalledTimes(1);
    expect(performance.markEnd).toHaveBeenCalledWith(
      'radio.snapshotProcessing'
    );

    failing.onLifecycle.mockImplementation(() => {
      throw new Error('broken disposal');
    });
    host.dispose();
    expect(healthy.onLifecycle).toHaveBeenCalledWith({ type: 'disconnect' });
    expect(logError).toHaveBeenCalledTimes(2);
  });

  it('isolates snapshot failures from later processors', () => {
    const bus = new ChannelBus();
    bus.subscribe(target(10), 'radio.snapshot');
    bus.subscribe(target(11), 'sector-timing.snapshot');
    const publish = vi.spyOn(bus, 'publish');
    let failSnapshot = false;
    const failing = fakeProcessor('radio.snapshot', 'event', (state) => {
      state.version += 1;
      failSnapshot = true;
    });
    const initialSnapshot = failing.snapshot;
    failing.snapshot = vi.fn(() => {
      if (failSnapshot) throw new Error('broken snapshot');
      return initialSnapshot();
    });
    const healthy = fakeProcessor(
      'sector-timing.snapshot',
      'event',
      (state) => {
        state.version += 1;
      }
    );
    const logError = vi.fn();
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      logError,
      definitions: [
        definition('radio.snapshot', () => failing),
        definition('sector-timing.snapshot', () => healthy),
      ],
    });

    host.onFrame({} as Telemetry);

    expect(healthy.onFrame).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith(
      'sector-timing.snapshot',
      expect.any(Object)
    );
    expect(logError).toHaveBeenCalledWith(
      '[ProcessorHost] radio.snapshot snapshot failed',
      expect.any(Error)
    );
  });

  it('creates processors only for visible demand and tears them down when hidden', () => {
    const bus = new ChannelBus();
    let visible = false;
    const renderer = target(5, () => visible);
    bus.subscribe(renderer, 'track-state.snapshot');
    const processors: FakeProcessor<'track-state.snapshot'>[] = [];
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      definitions: [
        definition('track-state.snapshot', () => {
          const processor = fakeProcessor('track-state.snapshot', 25);
          processors.push(processor);
          return processor;
        }),
      ],
    });

    host.onFrame({} as Telemetry);
    expect(processors).toHaveLength(0);

    visible = true;
    bus.rendererBecameVisible(renderer.id);
    host.onFrame({} as Telemetry);
    expect(processors).toHaveLength(1);
    expect(processors[0].onFrame).toHaveBeenCalledOnce();

    visible = false;
    bus.rendererBecameHidden(renderer.id);
    host.onFrame({} as Telemetry);
    expect(processors[0].onFrame).toHaveBeenCalledOnce();

    visible = true;
    bus.rendererBecameVisible(renderer.id);
    expect(processors).toHaveLength(2);
  });

  it('activates dependencies before their consumers', () => {
    const bus = new ChannelBus();
    bus.subscribe(target(6), 'relative-gaps.snapshot');
    const order: string[] = [];
    const reference = definition('reference-laps.snapshot', () => {
      order.push('reference');
      return fakeProcessor('reference-laps.snapshot', 'event');
    });
    const relative: ProcessorDefinition<'relative-gaps.snapshot'> = {
      channel: 'relative-gaps.snapshot',
      dependencies: ['reference-laps.snapshot'],
      metricsPrefix: 'relativeGap',
      create: (context) => {
        order.push('relative');
        expect(context.snapshot('reference-laps.snapshot')).toBeDefined();
        return fakeProcessor('relative-gaps.snapshot', 5);
      },
    };

    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      definitions: [relative, reference],
    });

    expect(order).toEqual(['reference', 'relative']);
    expect(host.snapshot('reference-laps.snapshot')).toBeDefined();

    bus.unsubscribe(6, 'relative-gaps.snapshot');
    expect(host.snapshot('reference-laps.snapshot')).toBeUndefined();
    expect(host.snapshot('relative-gaps.snapshot')).toBeUndefined();
  });

  it('seeds a cold late subscriber from the latest session', () => {
    const bus = new ChannelBus();
    const processor = fakeProcessor('reference-laps.snapshot', 'event');
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      definitions: [definition('reference-laps.snapshot', () => processor)],
    });
    host.onSession({} as Session);
    const renderer = target(9);

    bus.subscribe(renderer, 'reference-laps.snapshot');

    expect(processor.init).toHaveBeenCalledOnce();
    expect(renderer.send).toHaveBeenCalledOnce();
  });

  it('pauses retained processor state without discarding it', () => {
    const bus = new ChannelBus();
    const firstRenderer = target(12);
    bus.subscribe(firstRenderer, 'reference-laps.snapshot');
    const processor = fakeProcessor('reference-laps.snapshot', 'event');
    const pause = vi.fn();
    Object.assign(processor, { pause });
    const create = vi.fn(() => processor);
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      definitions: [
        definition('reference-laps.snapshot', create, undefined, true),
        definition('standings.snapshot', () =>
          fakeProcessor('standings.snapshot', 'event')
        ),
      ],
    });
    host.onFrame({} as Telemetry);

    bus.unsubscribe(firstRenderer.id, 'reference-laps.snapshot');
    bus.subscribe(target(14), 'standings.snapshot');
    host.onFrame({} as Telemetry);
    const secondRenderer = target(13);
    bus.subscribe(secondRenderer, 'reference-laps.snapshot');

    expect(pause).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledOnce();
    expect(secondRenderer.send).toHaveBeenCalledOnce();
  });

  it('records a pit stop completed entirely while no overlay subscribes', () => {
    const bus = new ChannelBus();
    const lifecycle = createSessionLifecycle();
    const first = target(1);
    bus.subscribe(first, 'standings.snapshot');
    const host = new ProcessorHost({
      bus,
      lifecycle,
      metrics: metrics(),
      definitions: [
        {
          ...definition('standings.snapshot', () => new StandingsProcessor()),
          processWhileUnsubscribed: true,
        },
      ],
    });
    const feed = (time: number, lap: number, onPitRoad: boolean) =>
      host.onFrame({
        SessionTime: { value: [time] },
        CarIdxLap: { value: [lap] },
        CarIdxOnPitRoad: { value: [onPitRoad] },
        CarIdxTrackSurface: { value: [onPitRoad ? 1 : 3] },
      } as unknown as Telemetry);
    feed(10, 1, false);
    bus.unsubscribe(first.id, 'standings.snapshot');
    feed(1200, 12, true);
    feed(1300, 13, false);
    const second = target(2);
    bus.subscribe(second, 'standings.snapshot');
    expect(second.send.mock.calls[0]?.[2]).toMatchObject({
      carIdxLap: [13],
      lastPitLap: [12],
      firstObservedLap: [1],
    });

    bus.unsubscribe(second.id, 'standings.snapshot');
    lifecycle._onDisconnect();
    expect(host.snapshot('standings.snapshot')).toBeUndefined();
  });

  it('disposes a processor it drops for lack of subscribers', () => {
    const bus = new ChannelBus();
    const renderer = target(12);
    bus.subscribe(renderer, 'reference-laps.snapshot');
    const processor = fakeProcessor('reference-laps.snapshot', 'event');
    const dispose = vi.fn();
    Object.assign(processor, { dispose });
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      definitions: [definition('reference-laps.snapshot', () => processor)],
    });
    host.onFrame({} as Telemetry);

    bus.unsubscribe(renderer.id, 'reference-laps.snapshot');
    host.onFrame({} as Telemetry);

    expect(dispose).toHaveBeenCalledOnce();
  });

  it('owns session and replay lifecycle dispatch and disposes once', () => {
    const bus = new ChannelBus();
    bus.subscribe(target(7), 'standings.snapshot');
    const lifecycle = createSessionLifecycle();
    const processor = fakeProcessor('standings.snapshot', 5);
    const setSourceReplay = vi.fn<(replay: boolean) => void>();
    Object.assign(processor, { setSourceReplay });
    const host = new ProcessorHost({
      bus,
      lifecycle,
      metrics: metrics(),
      aggregateReplay: true,
      definitions: [definition('standings.snapshot', () => processor)],
    });
    const session = {} as Session;

    host.onSession(session, 2);
    lifecycle._onEnter({ replay: true });
    host.dispose();
    host.dispose();

    expect(processor.init).toHaveBeenCalledWith(session, 2);
    expect(processor.onLifecycle).toHaveBeenCalledWith({
      type: 'enter',
      replay: false,
    });
    expect(setSourceReplay).toHaveBeenCalledWith(true);
    expect(processor.onLifecycle).toHaveBeenCalledTimes(2);
  });

  it('initializes late subscribers with the session number of the stored metadata', () => {
    const bus = new ChannelBus();
    const processor = fakeProcessor('session-bar.snapshot', 25);
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      definitions: [definition('session-bar.snapshot', () => processor)],
    });
    const session = {} as Session;

    host.onSession(session, 2);
    expect(processor.init).not.toHaveBeenCalled();

    bus.subscribe(target(1), 'session-bar.snapshot');
    expect(processor.init).toHaveBeenCalledExactlyOnceWith(session, 2);
    host.dispose();
  });

  it('continues processing when performance instrumentation fails', () => {
    const bus = new ChannelBus();
    bus.subscribe(target(8), 'radio.snapshot');
    const processor = fakeProcessor('radio.snapshot', 'event');
    const logError = vi.fn();
    const host = new ProcessorHost({
      bus,
      logError,
      metrics: {
        markStart: vi.fn(() => {
          throw new Error('metrics unavailable');
        }),
        markEnd: vi.fn(),
      },
      definitions: [definition('radio.snapshot', () => processor)],
    });

    host.onFrame({} as Telemetry);

    expect(processor.onFrame).toHaveBeenCalledOnce();
    expect(logError).toHaveBeenCalledOnce();
  });

  it('keeps a processWhileHidden processor fed while its only subscriber is hidden', () => {
    const bus = new ChannelBus();
    let visible = true;
    const renderer = target(16, () => visible);
    bus.subscribe(renderer, 'lap-times.snapshot');
    bus.subscribe(renderer, 'track-state.snapshot');
    const lapTimes = fakeProcessor('lap-times.snapshot', 'event');
    const trackState = fakeProcessor('track-state.snapshot', 25);
    const createLapTimes = vi.fn(() => lapTimes);
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      definitions: [
        {
          ...definition('lap-times.snapshot', createLapTimes),
          processWhileHidden: true,
        },
        definition('track-state.snapshot', () => trackState),
      ],
    });
    host.onFrame({} as Telemetry);

    visible = false;
    bus.rendererBecameHidden(renderer.id);
    host.onFrame({} as Telemetry);

    expect(lapTimes.onFrame).toHaveBeenCalledTimes(2);
    expect(createLapTimes).toHaveBeenCalledOnce();
    expect(host.snapshot('lap-times.snapshot')).toBeDefined();
    // The unflagged processor still follows visible demand.
    expect(trackState.onFrame).toHaveBeenCalledOnce();
    expect(host.snapshot('track-state.snapshot')).toBeUndefined();
  });

  it('seeds a shown window from a processWhileHidden processor without a new frame', () => {
    vi.useFakeTimers();
    const bus = new ChannelBus();
    let visible = true;
    const renderer = target(17, () => visible);
    bus.subscribe(renderer, 'lap-times.snapshot');
    const processor = fakeProcessor('lap-times.snapshot', 'event', (state) => {
      state.version += 1;
    });
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      definitions: [
        {
          ...definition('lap-times.snapshot', () => processor),
          processWhileHidden: true,
        },
      ],
    });
    host.onFrame({} as Telemetry);

    visible = false;
    bus.rendererBecameHidden(renderer.id);
    host.onFrame({} as Telemetry);
    host.onFrame({} as Telemetry);
    host.onFrame({} as Telemetry);
    vi.runAllTimers();
    const deliveriesBeforeShow = renderer.send.mock.calls.length;

    visible = true;
    bus.rendererBecameVisible(renderer.id);

    expect(processor.onFrame).toHaveBeenCalledTimes(4);
    expect(renderer.send).toHaveBeenCalledTimes(deliveriesBeforeShow + 1);
    expect(renderer.send).toHaveBeenLastCalledWith(
      CHANNEL_DELIVERY,
      'lap-times.snapshot',
      { version: 4 }
    );
    vi.runAllTimers();
    expect(renderer.send).toHaveBeenCalledTimes(deliveriesBeforeShow + 1);
  });

  it('deactivates a processWhileHidden processor when its last registered subscriber leaves', () => {
    const bus = new ChannelBus();
    const first = target(18, () => false);
    const second = target(19, () => false);
    const processors: FakeProcessor<'lap-times.snapshot'>[] = [];
    const host = new ProcessorHost({
      bus,
      metrics: metrics(),
      definitions: [
        {
          ...definition('lap-times.snapshot', () => {
            const processor = fakeProcessor('lap-times.snapshot', 'event');
            processors.push(processor);
            return processor;
          }),
          processWhileHidden: true,
        },
      ],
    });
    expect(processors).toHaveLength(0);

    // Both windows are hidden from the start, like a Gantry created with
    // `show: false`. Registered demand alone activates the processor.
    bus.subscribe(first, 'lap-times.snapshot');
    bus.subscribe(second, 'lap-times.snapshot');
    host.onFrame({} as Telemetry);
    expect(processors).toHaveLength(1);
    expect(processors[0].onFrame).toHaveBeenCalledOnce();

    bus.removeRenderer(first.id);
    expect(host.snapshot('lap-times.snapshot')).toBeDefined();

    bus.unsubscribe(second.id, 'lap-times.snapshot');
    expect(host.snapshot('lap-times.snapshot')).toBeUndefined();
    expect(first.send).not.toHaveBeenCalled();
    expect(second.send).not.toHaveBeenCalled();
  });
});

describe('processor tick rate', () => {
  const tickFrame = (tick: number) =>
    ({ SessionTick: { value: [tick] } }) as unknown as Telemetry;

  it('reads iRacing SessionTick as 60 ticks per second', () => {
    expect(iracingFrameClock(tickFrame(120))).toBe(2);
    expect(iracingFrameClock({} as Telemetry)).toBeUndefined();
  });

  const runsPerSecond = (tickRateHz: number, ticksPerFrame: number) => {
    const schedule = {};
    let runs = 0;
    for (let tick = 0; tick < 60 * 10; tick += ticksPerFrame) {
      if (takeTick(schedule, tickRateHz, iracingFrameClock(tickFrame(tick)))) {
        runs++;
      }
    }
    return runs / 10;
  };

  it('runs processors at their declared rate on 60 Hz iRacing frames', () => {
    expect(runsPerSecond(5, 1)).toBe(5);
    expect(runsPerSecond(10, 1)).toBe(10);
    expect(runsPerSecond(25, 1)).toBe(25);
  });

  it('keeps the declared rate when polling at a rate that does not divide it', () => {
    // 2 ticks per frame is a 30 Hz poll: 25 Hz must not round down to 15 Hz.
    expect(runsPerSecond(25, 2)).toBeCloseTo(25, 0);
    // 3 ticks per frame is a 20 Hz poll: a 25 Hz processor runs every frame.
    expect(runsPerSecond(25, 3)).toBe(20);
  });

  it('keeps the declared rate when the poll alternates 33 and 50 ms', () => {
    const schedule = {};
    let runs = 0;
    let tick = 0;
    for (let i = 0; i < 240; i++) {
      tick += i % 2 === 0 ? 2 : 3;
      if (takeTick(schedule, 25, iracingFrameClock(tickFrame(tick)))) runs++;
    }
    // 240 frames over 10 s is a 24 Hz poll, just under 25 Hz. It used to run
    // every other frame (12 Hz); the odd skip after a schedule restart is fine.
    expect(runs).toBeGreaterThan(220);
  });

  it('always runs event processors and frames without a clock', () => {
    expect(takeTick({}, 'event', 1)).toBe(true);
    expect(takeTick({ nextDueAt: 5 }, 5, undefined)).toBe(true);
  });

  it('runs on a frozen clock without moving the schedule, and restarts on a seek back', () => {
    const schedule = {};
    expect(takeTick(schedule, 5, 1)).toBe(true);
    expect(takeTick(schedule, 5, 1)).toBe(true);
    expect(takeTick(schedule, 5, 1.1)).toBe(false);
    expect(takeTick(schedule, 5, 1.2)).toBe(true);
    expect(takeTick(schedule, 5, 0.5)).toBe(true);
    expect(takeTick(schedule, 5, 0.6)).toBe(false);
    expect(takeTick(schedule, 5, 0.7)).toBe(true);
  });

  it('treats a repeat of a skipped frame as a frozen clock', () => {
    const schedule = {};
    expect(takeTick(schedule, 5, 1)).toBe(true);
    expect(takeTick(schedule, 5, 1.1)).toBe(false);
    expect(takeTick(schedule, 5, 1.1)).toBe(true);
    expect(takeTick(schedule, 5, 1.15)).toBe(false);
    expect(takeTick(schedule, 5, 1.2)).toBe(true);
  });

  it('reads SessionTick as seconds for the LMU mapping', () => {
    expect(sessionSecondsFrameClock(tickFrame(250.4))).toBe(250.4);
  });
});
