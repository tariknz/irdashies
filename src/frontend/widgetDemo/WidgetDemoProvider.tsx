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

let loadedRegistry: Promise<DemoRegistry> | undefined;

export const loadDemoRegistry = (): Promise<DemoRegistry> => {
  loadedRegistry ??= Promise.all(
    Object.values(demoModules).map((load) => load())
  ).then((modules) =>
    buildDemoRegistry(modules.map((module) => module.default))
  );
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
  const [registry, setRegistry] = useState<DemoRegistry | null>(null);

  useEffect(() => {
    if (!isDemoMode || registry) return;
    let cancelled = false;
    loadDemoRegistry()
      .then((loaded) => {
        if (!cancelled) setRegistry(loaded);
      })
      .catch((error: unknown) =>
        logger.error('[widgetDemo] Failed to load widget demo data', error)
      );
    return () => {
      cancelled = true;
    };
  }, [isDemoMode, registry]);

  const values = isDemoMode ? (registry?.get(widgetType) ?? null) : null;
  return (
    <WidgetDemoValuesProvider values={values}>
      {children}
    </WidgetDemoValuesProvider>
  );
};
