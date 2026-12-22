import { render, screen } from '@testing-library/react';
import { it, expect } from 'vitest';
import { WithWidgetDemo } from '@irdashies/frontend/widgetDemo/demoable';
import demo from '../widgetDemo';
import { FuelPitRejoin, PitRejoinView } from './FuelPitRejoin';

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
