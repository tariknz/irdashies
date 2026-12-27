import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi, afterEach } from 'vitest';
import { GridPanel } from '../shared/Broadcast/GridControls';
import { usePresentation } from '@irdashies/domain/broadcast/useGrid';
import { gridConfig } from '@irdashies/domain/broadcast/gridModel';
import { GridView } from './StartingGrid';
import { sample } from './demoData';

const c = gridConfig({
  rows: 3,
  effect: 'slide',
  stagger: true,
  initialHold: 0,
  finalHold: 0,
  transition: 1,
  pageSeconds: 2,
});
const state = {
  mode: 'manual' as const,
  offset: 0,
  started: 1000,
  paused: false,
  gridding: false,
};
const send = vi.fn();
function Harness({
  field = sample,
  available = true,
  paused = false,
}: {
  field?: typeof sample;
  available?: boolean;
  paused?: boolean;
}) {
  const view = usePresentation(
    field,
    c,
    { ...state, paused },
    undefined,
    available
  );
  return (
    <>
      <GridPanel view={view} send={send} />
      <GridView view={view} />
    </>
  );
}
afterEach(() => {
  vi.useRealTimers();
  send.mockClear();
});
it('shows class stripes only when the overall field has multiple classes', () => {
  const { rerender } = render(<Harness paused />);
  expect(screen.getAllByTitle('Pro').length).toBeGreaterThan(0);
  rerender(
    <Harness paused field={sample.filter((entry) => entry.key === 'pro')} />
  );
  expect(screen.queryByTitle('Pro')).toBeNull();
  expect(screen.getByText('T. Dadswell')).toBeTruthy();
});
it('takes even a paused grid off air when the controls close', () => {
  const { rerender } = render(<Harness paused />);
  expect(screen.getByText('ON AIR')).toBeTruthy();
  rerender(<Harness paused available={false} />);
  expect(screen.queryByLabelText('Starting Grid')).toBeNull();
  expect(screen.queryByText('T. Dadswell')).toBeNull();
});
it('keeps Gantry progress in step with the cards and expires the last page', () => {
  vi.useFakeTimers();
  vi.setSystemTime(1000);
  const { container } = render(<Harness />);
  expect(screen.getByText('1–6 of 24')).toBeTruthy();
  expect(
    container.querySelector('[aria-hidden="false"]')?.textContent
  ).toContain('Dadswell');
  fireEvent.click(screen.getByText('Next'));
  expect(send).toHaveBeenCalledWith({ action: 'seek', offset: 3000 });
  act(() => vi.advanceTimersByTime(3000));
  expect(screen.getByText('7–12 of 24')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Grid class'), {
    target: { value: 'am' },
  });
  expect(send).toHaveBeenCalledWith({ action: 'class', classKey: 'am' });
  act(() => vi.advanceTimersByTime(8000));
  expect(screen.queryByText('ON AIR')).toBeNull();
  expect(screen.getByText('Show')).toBeTruthy();
});
