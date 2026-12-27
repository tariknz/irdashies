import { describe, expect, it } from 'vitest';
import type { DashboardLayout } from '@irdashies/types';
import {
  gestureScale,
  scaleAfterResize,
  withWidgetLayout,
} from './resizeScale';

const box = (width: number, height: number, x = 0, y = 0) => ({
  x,
  y,
  width,
  height,
});

describe('scaleAfterResize', () => {
  it('keeps the scale when the widget only moves', () => {
    expect(scaleAfterResize(120, box(400, 200), box(400, 200, 50, 80))).toBe(
      120
    );
  });

  it('follows the side that changed', () => {
    expect(scaleAfterResize(100, box(400, 200), box(600, 200))).toBe(150);
    expect(scaleAfterResize(100, box(400, 200), box(400, 100))).toBe(50);
  });

  it('follows the smaller change on a corner drag, so the content fits', () => {
    expect(scaleAfterResize(100, box(400, 200), box(600, 260))).toBe(130);
    // Wider but shorter: shrinks to the new height.
    expect(scaleAfterResize(100, box(400, 200), box(560, 160))).toBe(80);
  });

  it('builds on the current scale', () => {
    expect(scaleAfterResize(80, box(400, 200), box(500, 200))).toBe(100);
  });

  it('stays within the widget scale limits', () => {
    expect(scaleAfterResize(150, box(400, 200), box(1200, 200))).toBe(200);
    expect(scaleAfterResize(60, box(400, 200), box(100, 200))).toBe(50);
  });

  it('copes with a missing scale and an empty starting size', () => {
    expect(scaleAfterResize(undefined, box(400, 200), box(400, 200))).toBe(100);
    expect(scaleAfterResize(100, box(0, 0), box(300, 0))).toBe(100);
  });
});

describe('gestureScale', () => {
  const anchor = { layout: box(400, 200), scale: 100 };

  it('scales from the start of the gesture', () => {
    expect(gestureScale(anchor, box(800, 200))).toBe(200);
    expect(gestureScale(anchor, box(400, 200, 30, 40))).toBe(100);
  });

  it('gives the starting scale back at the starting size', () => {
    expect(gestureScale({ ...anchor, scale: 120 }, box(400, 200))).toBe(120);
  });
});

describe('withWidgetLayout', () => {
  const dashboard = (): DashboardLayout => ({
    widgets: [
      { id: 'standings', enabled: true, layout: box(400, 200), scale: 100 },
      { id: 'relative', enabled: true, layout: box(300, 150), scale: 90 },
    ],
  });

  it('only changes the area without a scale', () => {
    const next = withWidgetLayout(dashboard(), 'standings', box(600, 200));
    expect(next.widgets[0]).toMatchObject({
      layout: box(600, 200),
      scale: 100,
    });
  });

  it('saves a given scale with the layout', () => {
    const next = withWidgetLayout(dashboard(), 'standings', box(600, 200), 150);
    expect(next.widgets[0]).toMatchObject({
      layout: box(600, 200),
      scale: 150,
    });
    // The saved scale is what the widget shows after a reload.
    expect(JSON.parse(JSON.stringify(next)).widgets[0].scale).toBe(150);
  });

  it('leaves the other widgets alone', () => {
    const before = dashboard();
    const next = withWidgetLayout(before, 'standings', box(600, 200), 150);
    expect(next.widgets[1]).toBe(before.widgets[1]);
  });

  it('ignores a widget that is no longer there', () => {
    const before = dashboard();
    expect(withWidgetLayout(before, 'gone', box(1, 1))).toBe(before);
  });
});
