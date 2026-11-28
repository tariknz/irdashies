import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LapHistoryChart } from './LapHistoryChart';

describe('lap history chart coordinates', () => {
  it('centers a single lap and spaces tied laps across the same height', () => {
    const lap = { lap: 1, time: 90 };
    const view = render(<LapHistoryChart history={[lap]} />);
    expect(view.container.querySelector('circle')).toHaveAttribute('cx', '120');
    expect(view.container.querySelector('circle')).toHaveAttribute('cy', '30');

    view.rerender(<LapHistoryChart history={[lap, { ...lap, lap: 2 }]} />);
    expect(view.container.querySelector('path')).toHaveAttribute(
      'd',
      'M6,30L234,30'
    );
  });

  it('places laps in chronological order and extrapolates the best-lap guide', () => {
    const history = [
      { lap: 8, time: 110 },
      { lap: 1, time: 90 },
      { lap: 3, time: 100 },
    ];
    const { container } = render(
      <LapHistoryChart history={history} best={77} />
    );
    const points = Array.from(container.querySelectorAll('circle'));
    expect(points.map((point) => point.getAttribute('cx'))).toEqual([
      '6',
      '120',
      '234',
    ]);
    expect(
      points.map((point) => Number(point.getAttribute('cy')).toFixed(3))
    ).toEqual(['46.923', '30.000', '13.077']);
    const [best, average] = container.querySelectorAll('line');
    expect(Number(best.getAttribute('y1'))).toBeCloseTo(68.923, 3);
    expect(Number(average.getAttribute('y1'))).toBeCloseTo(30);
  });
});
