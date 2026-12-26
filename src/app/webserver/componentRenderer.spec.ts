import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SIM_WIDGET_SUPPORT,
  type FuelProjectionSnapshot,
  type RacePlanState,
} from '@irdashies/types';
import { WebSocketBridge } from './componentRenderer';

class FakeWebSocket {
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  static latest?: FakeWebSocket;

  readonly sent: string[] = [];
  readyState = FakeWebSocket.OPEN;
  onopen?: () => void;
  onmessage?: (event: MessageEvent) => void;
  onerror?: (event: Event) => void;
  onclose?: () => void;

  constructor(readonly url: string) {
    FakeWebSocket.latest = this;
  }

  send(message: string): void {
    this.sent.push(message);
  }

  close(): void {
    this.readyState = FakeWebSocket.CLOSED;
  }

  /** One-shot handlers registered by the bridge's request/response helper. */
  readonly listeners = new Set<(event: MessageEvent) => void>();

  addEventListener = vi.fn(
    (_: string, handler: (event: MessageEvent) => void) => {
      this.listeners.add(handler);
    }
  );

  removeEventListener = vi.fn(
    (_: string, handler: (event: MessageEvent) => void) => {
      this.listeners.delete(handler);
    }
  );

  /** Delivers a server message to the socket handler and the one-shot ones. */
  deliver(message: unknown): void {
    const event = { data: JSON.stringify(message) } as MessageEvent;
    this.onmessage?.(event);
    [...this.listeners].forEach((handler) => handler(event));
  }

  /** Answers the last request of `type` the way the bridge proxy would. */
  reply(type: string, data: unknown): void {
    const request = [...this.sent]
      .reverse()
      .map((message) => JSON.parse(message))
      .find((message) => message.type === type);
    this.deliver({ type, requestId: request?.requestId, data });
  }
}

const projection: FuelProjectionSnapshot = {
  isReplay: false,
  fuelLevel: 40,
  fuelLevelPct: 0.5,
  currentLap: 2,
  lapDistPct: 0.25,
  currentLapUsage: 0.5,
  projectedLapUsage: 2,
  lastLapUsage: 2.1,
  sessionLapsRemain: 10,
  sessionTimeRemain: 900,
  sessionTimeTotal: 1800,
  sessionFlags: 0,
  sessionState: 4,
  sessionNum: 0,
  sessionLaps: 12,
  calculatedTotalRaceLaps: 12,
  estimatedLapsRemaining: 0,
  hasValidRaceEstimate: false,
  isFixedLapRace: true,
  sessionType: 'Race',
  isOnTrack: true,
  completedLaps: [],
  engine: {
    accumulatedRefuel: 0,
    isLapDistPctReset: false,
    lapCrossingTime: 90,
    lapStartFuel: 40.5,
    lastLap: 1,
    lastLapDistPct: 0.25,
    lastSessionFlags: 0,
    wasOnPitRoad: false,
    lapStartVirtualEnergy: 0,
    accumulatedEnergyRefill: 0,
  },
};

describe('WebSocketBridge channels', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the socket closed after its owner stops the bridge', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket);
    try {
      const bridge = new WebSocketBridge();
      const connecting = bridge.connect('http://localhost:3000');
      const socket = FakeWebSocket.latest;
      if (!socket) throw new Error('Expected a WebSocket connection');
      socket.onopen?.();
      await connecting;
      bridge.stop();
      socket.onclose?.();
      await vi.advanceTimersByTimeAsync(15000);
      expect(socket.readyState).toBe(FakeWebSocket.CLOSED);
      expect(FakeWebSocket.latest).toBe(socket);
    } finally {
      vi.useRealTimers();
    }
  });

  it('notifies asset consumers only when the current socket opens', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const bridge = new WebSocketBridge();
    try {
      const connecting = bridge.connect('http://localhost:3000');
      const original = FakeWebSocket.latest;
      original?.onopen?.();
      await connecting;
      const opened = vi.fn();
      const unsubscribe = bridge.onConnectionOpened(opened);

      original?.close();
      original?.onclose?.();
      expect(opened).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000);
      const replacement = FakeWebSocket.latest;
      expect(replacement).not.toBe(original);
      replacement?.onopen?.();
      expect(opened).toHaveBeenCalledOnce();
      original?.onopen?.();
      expect(opened).toHaveBeenCalledOnce();
      unsubscribe();
    } finally {
      bridge.stop();
      vi.useRealTimers();
    }
  });

  it('subscribes at the highest local rate and dispatches channel snapshots', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);

    const bridge = new WebSocketBridge();
    const first = vi.fn();
    const second = vi.fn();
    const unsubscribeFirst = bridge.subscribe('fuel.projection', first, 5);
    const connecting = bridge.connect('http://localhost:3000');
    const socket = FakeWebSocket.latest;
    socket?.onopen?.();
    await connecting;

    const unsubscribeSecond = bridge.subscribe('fuel.projection', second, 10);
    socket?.onmessage?.({
      data: JSON.stringify({
        type: 'channel',
        data: { channel: 'fuel.projection', payload: projection },
      }),
    } as MessageEvent);

    expect(first).toHaveBeenCalledWith(projection);
    expect(second).toHaveBeenCalledWith(projection);
    expect(socket?.sent.map((message) => JSON.parse(message))).toEqual([
      {
        type: 'channelSubscribe',
        data: { channel: 'fuel.projection', requestedRateHz: 5 },
      },
      {
        type: 'channelSubscribe',
        data: { channel: 'fuel.projection', requestedRateHz: 10 },
      },
    ]);

    unsubscribeSecond();
    expect(JSON.parse(socket?.sent.at(-1) ?? '{}')).toEqual({
      type: 'channelSubscribe',
      data: { channel: 'fuel.projection', requestedRateHz: 5 },
    });
    unsubscribeFirst();
    expect(JSON.parse(socket?.sent.at(-1) ?? '{}')).toEqual({
      type: 'channelUnsubscribe',
      data: { channel: 'fuel.projection' },
    });
  });

  it('preserves the channel default when another consumer requests less', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);

    const bridge = new WebSocketBridge();
    const unsubscribeDefault = bridge.subscribe('fuel.projection', vi.fn());
    const connecting = bridge.connect('http://localhost:3000');
    const socket = FakeWebSocket.latest;
    socket?.onopen?.();
    await connecting;
    const unsubscribeSlow = bridge.subscribe('fuel.projection', vi.fn(), 2);

    expect(JSON.parse(socket?.sent.at(-1) ?? '{}')).toEqual({
      type: 'channelSubscribe',
      data: { channel: 'fuel.projection', requestedRateHz: 5 },
    });

    unsubscribeDefault();
    expect(JSON.parse(socket?.sent.at(-1) ?? '{}')).toEqual({
      type: 'channelSubscribe',
      data: { channel: 'fuel.projection', requestedRateHz: 2 },
    });
    unsubscribeSlow();
  });

  it('drops channel callbacks when stopped', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);

    const bridge = new WebSocketBridge();
    const callback = vi.fn();
    bridge.subscribe('fuel.projection', callback);
    const connecting = bridge.connect('http://localhost:3000');
    const socket = FakeWebSocket.latest;
    socket?.onopen?.();
    await connecting;
    bridge.stop();

    socket?.onmessage?.({
      data: JSON.stringify({
        type: 'channel',
        data: { channel: 'fuel.projection', payload: projection },
      }),
    } as MessageEvent);

    expect(callback).not.toHaveBeenCalled();
  });

  it('subscribes to Inspector telemetry only while a consumer exists', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);

    const bridge = new WebSocketBridge();
    const connecting = bridge.connect('http://localhost:3000');
    const socket = FakeWebSocket.latest;
    socket?.onopen?.();
    await connecting;

    expect(socket?.sent).toEqual([]);
    const unsubscribe = bridge.onTelemetry(vi.fn());
    expect(JSON.parse(socket?.sent.at(-1) ?? '{}')).toEqual({
      type: 'telemetryInspectorSubscribe',
      data: { stream: 'telemetryInspector' },
    });

    unsubscribe?.();
    expect(JSON.parse(socket?.sent.at(-1) ?? '{}')).toEqual({
      type: 'telemetryInspectorUnsubscribe',
      data: { stream: 'telemetryInspector' },
    });
  });
});

describe('WebSocketBridge simulator compatibility', () => {
  afterEach(() => vi.unstubAllGlobals());

  const connected = async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const bridge = new WebSocketBridge();
    const connecting = bridge.connect('http://localhost:3000');
    const socket = FakeWebSocket.latest;
    socket?.onopen?.();
    await connecting;
    return { bridge, socket: socket as FakeWebSocket };
  };

  it('reports the running simulator from the initial state', async () => {
    // Browser views never receive OverlayManager's window message, so the
    // initial state is the only thing that tells them which sim is running --
    // and without it every widget passes the compatibility filter.
    const { bridge, socket } = await connected();
    const seen = vi.fn();

    socket.deliver({ type: 'initialState', data: { simulator: 'lmu' } });
    bridge.onSimulatorChanged(seen);

    expect(seen).toHaveBeenCalledWith('lmu');
  });

  it('reports the overlay language now, on a change and after a reconnect', async () => {
    const { bridge, socket } = await connected();
    const early = vi.fn();
    bridge.onLanguage(early);
    expect(early).not.toHaveBeenCalled();
    socket.deliver({ type: 'initialState', data: { language: 'de' } });
    expect(early.mock.calls).toEqual([['de']]);

    const late = vi.fn();
    const unsubscribe = bridge.onLanguage(late);
    expect(late.mock.calls).toEqual([['de']]);
    socket.deliver({ type: 'languageChanged', data: 'fr' });
    socket.deliver({ type: 'languageChanged', data: null });
    unsubscribe();
    // A reconnect repeats the initial state.
    socket.deliver({ type: 'initialState', data: { language: 'fr' } });
    socket.deliver({ type: 'initialState', data: { language: 'en' } });
    expect(late.mock.calls).toEqual([['de'], ['fr']]);
    expect(early.mock.calls).toEqual([['de'], ['fr'], ['en']]);
  });

  it('reports the running state to a page that renders after it arrived', async () => {
    const { bridge, socket } = await connected();
    const early = vi.fn();
    bridge.onRunningState(early);
    expect(early).not.toHaveBeenCalled();
    socket.deliver({ type: 'initialState', data: { isRunning: true } });

    const late = vi.fn();
    const unsubscribe = bridge.onRunningState(late);
    expect(late.mock.calls).toEqual([[true]]);
    socket.deliver({ type: 'runningState', data: false });
    unsubscribe?.();
    socket.deliver({ type: 'runningState', data: true });
    expect(late.mock.calls).toEqual([[true], [false]]);
    expect(early.mock.calls).toEqual([[true], [false], [true]]);
  });

  it('forwards a simulator change to its subscribers', async () => {
    const { bridge, socket } = await connected();
    const seen = vi.fn();
    const unsubscribe = bridge.onSimulatorChanged(seen);

    socket.deliver({ type: 'simulatorChanged', data: 'iracing' });
    expect(seen).toHaveBeenCalledWith('iracing');

    unsubscribe?.();
    socket.deliver({ type: 'simulatorChanged', data: 'lmu' });
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('answers the seeding requests over the socket', async () => {
    const { bridge, socket } = await connected();

    const simulator = bridge.getActiveSimulator();
    socket.reply('getActiveSimulator', 'lmu');
    await expect(simulator).resolves.toBe('lmu');

    const support = bridge.getSimWidgetSupport();
    socket.reply('getSimWidgetSupport', {
      message: 'nope',
      disabledWidgets: { iracing: [], lmu: ['input'] },
    });
    await expect(support).resolves.toEqual({
      message: 'nope',
      disabledWidgets: { iracing: [], lmu: ['input'] },
    });

    const available = bridge.getAvailableSimulators();
    socket.reply('getAvailableSimulators', ['iracing']);
    await expect(available).resolves.toEqual(['iracing']);
  });

  it('falls back rather than hanging when the socket is down', async () => {
    // A hung promise would leave the filtering permanently undecided; the
    // bundled defaults are the same thing the Electron renderer starts on.
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const bridge = new WebSocketBridge();

    await expect(bridge.getActiveSimulator()).resolves.toBeNull();
    await expect(bridge.getSimWidgetSupport()).resolves.toEqual(
      DEFAULT_SIM_WIDGET_SUPPORT
    );
    await expect(bridge.getAvailableSimulators()).resolves.toEqual([]);
  });
});

describe('WebSocketBridge image responses', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    'getGarageCoverImageAsDataUrl',
    'getPlayerIconImageAsDataUrl',
  ] as const)(
    '%s validates the response before returning it to image consumers',
    async (method) => {
      vi.stubGlobal('WebSocket', FakeWebSocket);
      const bridge = new WebSocketBridge();
      const connecting = bridge.connect('http://localhost:3000');
      const socket = FakeWebSocket.latest;
      socket?.onopen?.();
      await connecting;
      for (const payload of [
        'data:image/png;base64,YQ==',
        'data:image/svg+xml;base64,PHN2Zy8+',
        'https://example.com/image.png',
        'javascript:alert(1)',
        'data:text/html;base64,PHN2Zy8+',
        42,
        {},
        null,
      ]) {
        const response = bridge[method]('image.png');
        socket?.reply(method, payload);
        await expect(response).resolves.toBe(
          typeof payload === 'string' && payload.startsWith('data:image/')
            ? payload
            : null
        );
        expect(socket?.listeners.size).toBe(0);
      }
      bridge.stop();
    }
  );
});

describe('WebSocketBridge race plan state', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const reconnectedWithSubscriber = async () => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const bridge = new WebSocketBridge();
    const connecting = bridge.connect('http://localhost:3000');
    (FakeWebSocket.latest as FakeWebSocket).onopen?.();
    await connecting;
    const callback = vi.fn();
    bridge.onRacePlanState(callback);
    (FakeWebSocket.latest as FakeWebSocket).onclose?.();
    await vi.advanceTimersByTimeAsync(1000);
    const socket = FakeWebSocket.latest as FakeWebSocket;
    socket.onopen?.();
    return { bridge, socket, callback };
  };

  const state = (fetchedAt: number) =>
    ({ fetchedAt }) as unknown as RacePlanState;

  it('seeds the current state after a reconnect', async () => {
    const { bridge, socket, callback } = await reconnectedWithSubscriber();
    socket.reply('racePlan:getState', state(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(callback).toHaveBeenLastCalledWith(state(1));
    bridge.stop();
  });

  it('drops a reconnect seed once a newer push has arrived', async () => {
    const { bridge, socket, callback } = await reconnectedWithSubscriber();
    socket.deliver({ type: 'racePlanState', data: state(2) });
    socket.reply('racePlan:getState', state(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenLastCalledWith(state(2));
    bridge.stop();
  });
});

describe('WebSocketBridge pit lane calibration', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const connected = async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const bridge = new WebSocketBridge();
    const connecting = bridge.connect('http://localhost:3000');
    const socket = FakeWebSocket.latest as FakeWebSocket;
    socket.onopen?.();
    await connecting;
    return { bridge, socket };
  };

  it('carries source identity and revision through typed read/save/reset requests', async () => {
    const { bridge, socket } = await connected();
    const calibration = {
      trackId: '47',
      sourceId: 'source-one',
      revision: 2,
      data: null,
    };
    const read = bridge.getPitLaneData('47');
    socket.reply('pitLane:getData', calibration);
    expect(await read).toEqual(calibration);
    const saving = bridge.updatePitLaneData(
      '47',
      { pitEntryPct: 0.92 },
      2,
      'source-one'
    );
    expect(JSON.parse(socket.sent.at(-1) ?? '{}').data).toEqual({
      trackId: '47',
      update: { pitEntryPct: 0.92 },
      revision: 2,
      sourceId: 'source-one',
    });
    socket.reply('pitLane:updateData', true);
    expect(await saving).toBe(true);
    const resetting = bridge.resetPitLaneData('47');
    socket.reply('pitLane:resetData', null);
    await resetting;
    bridge.stop();
  });

  it('rejects failed reset responses instead of reporting success', async () => {
    const { bridge, socket } = await connected();
    const resetting = bridge.resetPitLaneData('47');
    const expected = expect(resetting).rejects.toThrow('disk full');
    const request = JSON.parse(socket.sent.at(-1) ?? '{}');
    socket.deliver({
      type: 'pitLane:resetData',
      requestId: request.requestId,
      error: 'disk full',
    });
    await expected;
    bridge.stop();
  });

  it('reloads calibration after reconnect so an offline browser sees a missed reset', async () => {
    vi.useFakeTimers();
    const { bridge, socket } = await connected();
    const callback = vi.fn();
    bridge.subscribe('pit-lane.reset', callback);
    socket.onclose?.();
    await vi.advanceTimersByTimeAsync(1000);
    const reconnected = FakeWebSocket.latest as FakeWebSocket;
    reconnected.onopen?.();
    reconnected.reply('pitLane:getCurrentTrack', {
      trackId: '47',
      trackName: 'Laguna Seca',
      hasCalibration: false,
    });
    await vi.advanceTimersByTimeAsync(0);
    reconnected.reply('pitLane:getData', {
      trackId: '47',
      sourceId: 'new-main-instance',
      revision: 0,
      data: null,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(callback).toHaveBeenCalledWith({
      trackId: '47',
      sourceId: 'new-main-instance',
      revision: 0,
      data: null,
    });
    bridge.stop();
  });
});
