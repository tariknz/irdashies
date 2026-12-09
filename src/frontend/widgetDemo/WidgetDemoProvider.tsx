import { useContext, useEffect, useState, type ReactNode } from 'react';
import logger from '@irdashies/utils/logger';
import {
  buildDemoRegistry,
  DemoModeContext,
  WidgetDemoValuesProvider,
  type DemoRegistry,
  type WidgetDemo,
} from './demoable';

const demoModules = import.meta.glob<{ default: WidgetDemo }>(
  '../components/**/widgetDemo.ts'
);

const EMPTY_REGISTRY: DemoRegistry = new Map();

let loadedRegistry: Promise<DemoRegistry> | undefined;
let resolvedRegistry: DemoRegistry | undefined;

export const loadDemoRegistry = (): Promise<DemoRegistry> => {
  loadedRegistry ??= Promise.all(
    Object.values(demoModules).map((load) => load())
  )
    .then((modules) => {
      resolvedRegistry = buildDemoRegistry(
        modules.map((module) => module.default)
      );
      return resolvedRegistry;
    })
    .catch((error: unknown) => {
      loadedRegistry = undefined;
      throw error;
    });
  return loadedRegistry;
};

export const WidgetDemoProvider = ({
  widgetType,
  children,
}: {
  widgetType: string;
  children: ReactNode;
}) => {
  const isDemoMode = useContext(DemoModeContext);
  const [loaded, setLoaded] = useState<DemoRegistry | null>(null);
  const registry = loaded ?? resolvedRegistry ?? null;

  useEffect(() => {
    if (!isDemoMode || registry) return;
    let cancelled = false;
    loadDemoRegistry()
      .then((result) => {
        if (!cancelled) setLoaded(result);
      })
      .catch((error: unknown) => {
        logger.error('[widgetDemo] Failed to load widget demo data', error);
        if (!cancelled) setLoaded(EMPTY_REGISTRY);
      });
    return () => {
      cancelled = true;
    };
  }, [isDemoMode, registry]);

  if (isDemoMode && !registry) return null;

  const values = isDemoMode ? (registry?.get(widgetType) ?? null) : null;
  return (
    <WidgetDemoValuesProvider values={values}>
      {children}
    </WidgetDemoValuesProvider>
  );
};
