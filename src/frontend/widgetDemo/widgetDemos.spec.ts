import { describe, expect, it } from 'vitest';
import { WIDGET_MANIFESTS } from '@irdashies/types';
import type { WidgetDemo } from './demoable';

const demoModules = import.meta.glob<{ default: WidgetDemo }>(
  '../components/**/widgetDemo.ts',
  { eager: true }
);

const demos = Object.entries(demoModules).map(([path, module]) => ({
  path,
  demo: module.default,
}));

describe('widget demos', () => {
  const widgetIds = new Set(WIDGET_MANIFESTS.map((manifest) => manifest.id));

  it('are found', () => {
    expect(demos.length).toBeGreaterThan(0);
  });

  it.each(demos)('$path names registered widgets', ({ demo }) => {
    expect(demo.widgets.length).toBeGreaterThan(0);
    for (const id of demo.widgets) expect(widgetIds).toContain(id);
  });

  it.each(demos)('$path only replaces demoable hooks', ({ demo }) => {
    expect(demo.values.length).toBeGreaterThan(0);
    for (const value of demo.values) {
      expect(typeof value.hook).toBe('function');
      expect(typeof (value.hook as { live?: unknown }).live).toBe('function');
      expect(typeof value.useValue).toBe('function');
    }
  });

  it('give each widget a single demo', () => {
    const ids = demos.flatMap(({ demo }) => demo.widgets);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
