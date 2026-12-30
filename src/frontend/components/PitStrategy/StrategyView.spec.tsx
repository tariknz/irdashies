import { expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { demo } from './demoData';
import { visibleRows, StrategyView } from './StrategyView';

it('rotates through all 50 cars without changing their ranks', () => {
  const rows = Array.from({ length: 50 }, (_, idx) => ({
    ...demo.rows[0],
    idx,
    position: idx + 1,
    effective: 50 - idx,
  }));
  const data = { ...demo, rows, player: 23 };
  for (let i = 0; i < 5; i++) {
    const page = visibleRows({ ...data, time: i * 10 }, false, 10);
    expect(page.rows).toEqual(rows.slice(10 * i, 10 * i + 10));
  }
  expect(visibleRows(data, true, 10).rows).toEqual(rows.slice(21, 26));
  expect(visibleRows({ ...data, time: 50 }, false, 10).start).toBe(0);
  expect(
    visibleRows({ ...data, time: 40, rows: rows.slice(0, 43) }, false, 10).rows
  ).toHaveLength(3);
});
it('shows the two layouts and suppresses stale rows while seeking', () => {
  const render = (mode: 'relative' | 'class', seeking = false) =>
    renderToStaticMarkup(
      <StrategyView data={{ ...demo, seeking }} mode={mode} />
    );
  expect(render('relative')).toContain('YOU');
  expect(render('class')).toContain('Nguyen');
  expect(render('class', true)).toBe('');
});
