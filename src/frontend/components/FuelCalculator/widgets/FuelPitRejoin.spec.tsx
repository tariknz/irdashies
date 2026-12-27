import { act, render, screen } from '@testing-library/react';
import { it, expect, vi } from 'vitest';
import type { PitStopEstimateSnapshot } from '@irdashies/types';
import { WithWidgetDemo } from '@irdashies/frontend/widgetDemo/demoable';
import demo from '../widgetDemo';
import { FuelPitRejoin, PitRejoinView } from './FuelPitRejoin';

vi.mock('@irdashies/context', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@irdashies/context')>()),
  useSessionDrivers: () => [
    { CarIdx: 1, CarNumber: '1', UserName: 'Prototype' },
    { CarIdx: 22, CarNumber: '49', UserName: 'Class rival' },
  ],
}));

it('defaults to class gaps and slows just the fuel display during a stop', () => {
  let send!: (snapshot: PitStopEstimateSnapshot) => void;
  let rateHz: number | undefined;
  const subscribe = (_channel: string, receive: typeof send, rate?: number) => {
    send = receive;
    rateHz = rate;
    return () => undefined;
  };
  vi.stubGlobal('channelBridge', { subscribe });
  const snapshot: PitStopEstimateSnapshot = {
    sessionNum: 1,
    version: 1,
    state: 'ok',
    inStop: false,
    fuelStopNeeded: true,
    lossSeconds: 43.1,
    lapsLost: 0,
    offsetPct: 0.5,
    offsetFarPct: 0.6,
    offsetNearPct: 0.4,
    aheadCarIdx: 1,
    aheadGapSeconds: 0.2,
    behindCarIdx: null,
    behindGapSeconds: null,
    trafficUncertain: true,
    classTraffic: {
      ahead: 22,
      aheadGap: 17.1,
      behind: null,
      behindGap: null,
      uncertain: false,
    },
  };
  try {
    const { container, rerender, unmount } = render(<FuelPitRejoin />);
    act(() => send(snapshot));
    expect(rateHz).toBe(4);
    expect(container.textContent).toContain('Behind#49 Class rival17.1s');
    expect(container.textContent).not.toContain('Prototype');
    expect(screen.queryByText('Close call')).toBeNull();
    act(() =>
      send({
        ...snapshot,
        inStop: true,
        lossSeconds: 12.3,
        version: 2,
        fuelTraffic: snapshot,
        classTraffic: undefined,
        aheadCarIdx: null,
      })
    );
    expect(rateHz).toBe(1);
    expect(container.textContent).toContain('13s left');
    expect(container.textContent).toContain('Behind#49 Class rival17.1s');
    rerender(<FuelPitRejoin rejoinTraffic="all" />);
    expect(container.textContent).toContain('Behind#1 Prototype0.2s');
    expect(screen.getByText('Close call')).toBeTruthy();
    const optional = {
      ...snapshot,
      inStop: true,
      version: 3,
      leaveNow: {
        ...snapshot,
        lossSeconds: 6,
        aheadGapSeconds: 1.2,
        trafficUncertain: false,
      },
    };
    act(() => send(optional));
    expect(screen.getByText('Leave now')).toBeTruthy();
    expect(screen.getByText('Finish repairs')).toBeTruthy();
    expect(container.textContent).toContain('Behind#1 Prototype1.2s');
    rerender(<FuelPitRejoin />);
    expect(screen.getAllByText('17.1s')).toHaveLength(2);
    expect(container.textContent).not.toContain('Prototype');
    act(() =>
      send({
        ...optional,
        version: 4,
        leaveNow: { ...optional.leaveNow, lossSeconds: 5 },
      })
    );
    expect(screen.getByText('5s left')).toBeTruthy();
    expect(rateHz).toBe(1);
    act(() => send({ ...snapshot, version: 5, classTraffic: undefined }));
    expect(screen.queryByText('Leave now')).toBeNull();
    expect(rateHz).toBe(4);
    rerender(<FuelPitRejoin />);
    expect(container.textContent).not.toContain('Prototype');
    expect(screen.getByText('No class rivals projected')).toBeTruthy();
    unmount();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('describes each gap from the point of view of the pitting driver', () => {
  render(
    <WithWidgetDemo demo={demo}>
      <FuelPitRejoin />
    </WithWidgetDemo>
  );
  expect(screen.getByText('Class').parentElement?.textContent).toContain(
    'P4 \u2192 P7Lose 3'
  );
  expect(screen.queryByText('Overall')).toBeNull();
  expect(screen.getByText('Behind').parentElement?.textContent).toContain(
    '#24 Alex Morgan2.8s'
  );
  expect(screen.getByText('Ahead of').parentElement?.textContent).toContain(
    '#12 Sam Lee1.6s'
  );
});

it('can show both positions, only overall or hide position changes', () => {
  const prediction = {
    state: 'ok' as const,
    needed: true,
    inStop: false,
    loss: 20,
    uncertain: false,
    ahead: null,
    behind: null,
    aheadGap: null,
    behindGap: null,
    position: {
      classBefore: 3,
      classAfter: 3,
      overallBefore: 9,
      overallAfter: 8,
    },
  };
  const { rerender } = render(
    <PitRejoinView prediction={prediction} rejoinPosition="both" />
  );
  expect(screen.getByText('Hold')).toBeTruthy();
  expect(screen.getByText('Gain 1')).toBeTruthy();
  rerender(<PitRejoinView prediction={prediction} rejoinPosition="overall" />);
  expect(screen.queryByText('Class')).toBeNull();
  expect(screen.getByText('Overall')).toBeTruthy();
  rerender(<PitRejoinView prediction={prediction} rejoinPosition="off" />);
  expect(screen.queryByText('Overall')).toBeNull();
});

it('uses the configured label, loss and visibility, including during service', () => {
  const props = {
    drivers: [{ CarIdx: 2, CarNumber: '07', UserName: 'Sam Lee' }],
    prediction: {
      state: 'ok' as const,
      loss: 12,
      needed: false,
      inStop: false,
      uncertain: true,
      ahead: null,
      aheadGap: null,
      behind: 2,
      behindGap: 0.5,
    },
  };
  const { container, rerender } = render(
    <PitRejoinView {...props} rejoinWhen="needed" />
  );
  expect(container.textContent).toBe('');
  rerender(
    <PitRejoinView
      {...props}
      prediction={{ ...props.prediction, inStop: true }}
      rejoinIdentity="number"
      rejoinShowLoss={false}
      rejoinWhen="needed"
    />
  );
  expect(container.textContent).toBe('RejoiningClose callAhead of#070.5s');
});
