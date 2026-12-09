import { createContext, useContext, type ReactNode } from 'react';

type Hook<Args extends unknown[], Result> = (...args: Args) => Result;

export type DemoableHook<Args extends unknown[], Result> = Hook<
  Args,
  Result
> & {
  readonly live: Hook<Args, Result>;
};

export interface DemoValue {
  readonly hook: unknown;
  readonly useValue: unknown;
}

export interface WidgetDemo {
  readonly widgets: readonly string[];
  readonly values: readonly DemoValue[];
}

export type DemoValues = ReadonlyMap<unknown, unknown>;

export type DemoRegistry = ReadonlyMap<string, DemoValues>;

const WidgetDemoContext = createContext<DemoValues | null>(null);

export const DemoModeContext = createContext(false);

export const demoable = <Args extends unknown[], Result>(
  hook: Hook<Args, Result>
): DemoableHook<Args, Result> => {
  const useDemoable = (...args: Args): Result => {
    const values = useContext(WidgetDemoContext);
    const useValue =
      (values?.get(useDemoable) as Hook<Args, Result> | undefined) ?? hook;
    return useValue(...args);
  };
  return Object.assign(useDemoable, { live: hook });
};

export const demoValue = <Args extends unknown[], Result>(
  hook: DemoableHook<Args, Result>,
  useValue: Hook<Args, Result>
): DemoValue => ({ hook, useValue });

export const defineWidgetDemo = (
  widgets: string | readonly string[],
  values: readonly DemoValue[]
): WidgetDemo => ({
  widgets: typeof widgets === 'string' ? [widgets] : widgets,
  values,
});

export const demoValuesOf = (demo: WidgetDemo): DemoValues =>
  new Map<unknown, unknown>(
    demo.values.map((value) => [value.hook, value.useValue])
  );

export const buildDemoRegistry = (
  demos: readonly WidgetDemo[]
): DemoRegistry => {
  const registry = new Map<string, DemoValues>();
  for (const demo of demos) {
    const values = demoValuesOf(demo);
    for (const widget of demo.widgets) registry.set(widget, values);
  }
  return registry;
};

export const WidgetDemoValuesProvider = ({
  values,
  children,
}: {
  values: DemoValues | null;
  children: ReactNode;
}) => (
  <WidgetDemoContext.Provider key={values ? 'demo' : 'live'} value={values}>
    {children}
  </WidgetDemoContext.Provider>
);

export const WithWidgetDemo = ({
  demo,
  children,
}: {
  demo: WidgetDemo;
  children: ReactNode;
}) => (
  <WidgetDemoValuesProvider values={demoValuesOf(demo)}>
    {children}
  </WidgetDemoValuesProvider>
);
