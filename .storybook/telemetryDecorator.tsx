import { Decorator } from '@storybook/react-vite';
import {
  DashboardProvider,
  RunningStateProvider,
  SessionProvider,
  StoryTelemetryProvider,
} from '@irdashies/context';
import { generateMockDataFromPath } from '../src/app/bridge/iracingSdk/mock-data/generateMockData';
import { mockDashboardBridge } from './mockDashboardBridge';
import type { DashboardBridge, DashboardLayout } from '@irdashies/types';
import { defaultDashboard } from '@irdashies/types';
import { type ComponentType, useMemo } from 'react';

export const createMockBridgeWithConfig = (
  widgetConfigOverrides: Record<string, Record<string, unknown>>,
  generalSettingsOverride: Partial<DashboardLayout['generalSettings']> = {}
): DashboardBridge => {
  const modifiedDashboard: DashboardLayout = {
    ...defaultDashboard,
    generalSettings: {
      ...defaultDashboard.generalSettings,
      ...generalSettingsOverride,
    },
    widgets: defaultDashboard.widgets.map((widget) => {
      const configOverride = widgetConfigOverrides[widget.id];
      if (configOverride) {
        return {
          ...widget,
          config: {
            ...widget.config,
            ...configOverride,
          },
        };
      }
      return widget;
    }),
  };

  return {
    ...mockDashboardBridge,
    resetDashboard: async () => modifiedDashboard,
    dashboardUpdated: (callback) => {
      callback(modifiedDashboard, undefined);
      return () => undefined;
    },
  };
};

function withTelemetry(
  path: string | undefined,
  dashboard: DashboardBridge
): Decorator {
  const DecoratorComponent = (Story: ComponentType) => {
    const source = useMemo(() => generateMockDataFromPath(path), [path]);
    return (
      <>
        <SessionProvider bridge={source} />
        <StoryTelemetryProvider bridge={source} />
        <DashboardProvider bridge={dashboard}>
          <RunningStateProvider bridge={source}>
            <Story />
          </RunningStateProvider>
        </DashboardProvider>
      </>
    );
  };
  DecoratorComponent.displayName = 'TelemetryDecorator';
  return DecoratorComponent;
}

export const TelemetryDecorator = (path?: string): Decorator =>
  withTelemetry(path, mockDashboardBridge);

export const TelemetryDecoratorWithConfig = (
  path?: string,
  widgetConfigOverrides: Record<string, Record<string, unknown>> = {},
  generalSettingsOverride: Partial<DashboardLayout['generalSettings']> = {}
): Decorator =>
  withTelemetry(
    path,
    createMockBridgeWithConfig(widgetConfigOverrides, generalSettingsOverride)
  );
