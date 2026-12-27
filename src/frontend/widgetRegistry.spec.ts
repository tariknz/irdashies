import { describe, expect, it } from 'vitest';
import {
  WIDGET_MANIFESTS,
  WIDGET_ORDER,
  getWidgetManifest,
} from '@irdashies/types';
import { WIDGET_MAP, getWidget } from './WidgetIndex';
import { WIDGET_SETTINGS } from './components/Settings/SettingsLoader';

const runtimeModules = import.meta.glob<{
  default: { id: string; channels?: readonly string[] };
}>('./components/*/widgetRuntimeDefinition.ts', { eager: true });
const widgetModules = import.meta.glob<{
  default: { id: string } | readonly { id: string }[];
}>('./components/*/widget.ts', { eager: true });
const widgetSources = import.meta.glob<string>('./components/*/widget.ts', {
  eager: true,
  query: '?raw',
  import: 'default',
});

const storyFolders = new Set(
  Object.keys(import.meta.glob('./components/*/**/*.stories.tsx')).map(
    (path) => path.split('/')[2]
  )
);

const sorted = (ids: string[]) => [...ids].sort();

describe('widget registry', () => {
  const manifestIds = sorted(WIDGET_MANIFESTS.map((m) => m.id));

  it('has a Storybook story for every registered widget folder', () => {
    for (const path of Object.keys(widgetModules)) {
      expect(storyFolders.has(path.split('/')[2]), path).toBe(true);
    }
  });

  it('has unique manifest ids', () => {
    expect(new Set(manifestIds).size).toBe(manifestIds.length);
  });

  it('keeps manifests, components, settings and runtime definitions in sync', () => {
    expect(sorted(Object.keys(WIDGET_MAP))).toEqual(manifestIds);
    // Telemetry Inspector's settings live on the Advanced page.
    expect(sorted(Object.keys(WIDGET_SETTINGS))).toEqual(
      manifestIds.filter((id) => id !== 'telemetryinspector')
    );
    expect(
      sorted(Object.values(runtimeModules).map((m) => m.default.id))
    ).toEqual(manifestIds);
  });

  it('flags every lap-history reader in its manifest', () => {
    // Lap history is only recorded for widgets whose manifest says so.
    const readers = Object.values(runtimeModules)
      .filter((m) => m.default.channels?.includes('lap-history.snapshot'))
      .map((m) => m.default.id);
    const flagged = WIDGET_MANIFESTS.filter((m) => m.usesLapHistory).map(
      (m) => m.id
    );
    expect(sorted(flagged)).toEqual(sorted(readers));
  });

  it('declares each widget id exactly once across widget.ts files', () => {
    const ids = Object.values(widgetModules).flatMap(({ default: m }) =>
      (Array.isArray(m) ? m : [m]).map((w) => w.id)
    );
    expect(sorted(ids)).toEqual(manifestIds);
  });

  it('keeps eager registration files free of static implementation imports', () => {
    for (const [path, source] of Object.entries(widgetSources)) {
      expect(
        source.match(/import\s+(?!type\b)[^;]*?\sfrom\s*['"]\./g) ?? [],
        path
      ).toEqual([]);
      const components = [...source.matchAll(/component:\s*([\w$]+)/g)].map(
        (match) => match[1]
      );
      expect(components.length, path).toBeGreaterThan(0);
      expect(
        components.every((name) => name === 'lazyWidget'),
        path
      ).toBe(true);
    }
  });

  it('keeps widget.ts files from importing other widget folders (N3)', () => {
    for (const [path, source] of Object.entries(widgetSources)) {
      const folder = path.split('/')[2];
      // Static and dynamic imports, either quote style.
      const specifiers = [
        ...source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g),
      ].map((m) => m[1]);
      const crossImports = specifiers.filter((spec) => {
        const aliased = spec.match(/^@irdashies\/components\/([^/]+)/);
        if (aliased) return aliased[1] !== folder;
        const sibling = spec.match(/^\.\.\/([^./][^/]*)/);
        return !!sibling && sibling[1] !== folder;
      });
      expect(crossImports, path).toEqual([]);
      // WidgetIndex sits above the widgets (R1.1): WidgetModule comes from
      // @irdashies/domain.
      expect(
        specifiers.filter((spec) => spec.includes('WidgetIndex')),
        path
      ).toEqual([]);
    }
  });

  it('lists only real widget ids in WIDGET_ORDER', () => {
    expect(WIDGET_ORDER.filter((id) => !manifestIds.includes(id))).toEqual([]);
  });

  it('ignores prototype keys', () => {
    expect(getWidgetManifest('__proto__')).toBeUndefined();
    expect(getWidget('toString')).toBeUndefined();
  });

  it('uses one registered component for live and demo hosts', () => {
    for (const manifest of WIDGET_MANIFESTS)
      expect(getWidget(manifest.id), manifest.id).toBeDefined();
    for (const { default: module } of Object.values(widgetModules))
      for (const widget of Array.isArray(module) ? module : [module])
        expect(widget).not.toHaveProperty('preview');
  });
});
