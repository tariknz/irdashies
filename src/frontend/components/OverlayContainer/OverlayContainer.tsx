import { memo, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  useDashboard,
  useRunningState,
  useResetOnDisconnect,
  useWidgetsForThisDisplay,
  rendersInOwnWindow,
  SectorTimingUpdater,
  useHiddenWidgetIds,
} from '@irdashies/context';
import { getWidgetManifest, type WidgetLayout } from '@irdashies/types';
import { WidgetContainer } from '../WidgetContainer';
import { getWidget } from '../../WidgetIndex';
import { XIcon } from '@phosphor-icons/react';
import { ErrorBoundary } from '../ErrorBoundary/ErrorBoundary';
import { PushToPassUpdater } from './PushToPassUpdater';
import { PitLapUpdater } from './PitLapUpdater';
import { WidgetRuntimeProvider } from '../../widgetRuntime';
import { WidgetInstanceProvider } from '@irdashies/domain/widgetInstance';

export const OverlayContainer = memo(() => {
  const {
    currentDashboard,
    dashboardProfileId,
    editMode,
    onDashboardUpdated,
    bridge,
  } = useDashboard();
  const { running } = useRunningState();
  useResetOnDisconnect(running);

  // Session-only per-widget visibility, toggled via a hotkey.
  const hiddenWidgetIds = useHiddenWidgetIds();

  const handleExitEditMode = useCallback(() => {
    bridge.toggleLockOverlays();
  }, [bridge]);

  const dashboardRef = useRef(currentDashboard);
  useEffect(() => {
    dashboardRef.current = currentDashboard;
  }, [currentDashboard]);
  const handleDisableWidget = useCallback(
    (widgetId: string) => {
      onDashboardUpdated?.(
        (latest) => ({
          ...latest,
          widgets: latest.widgets.map((widget) =>
            widget.id === widgetId ? { ...widget, enabled: false } : widget
          ),
        }),
        { profileId: dashboardProfileId }
      );
    },
    [onDashboardUpdated, dashboardProfileId]
  );

  const handleOpenWidgetSettings = useCallback(
    (widgetId: string) => {
      const dashboard = dashboardRef.current;
      const widget = dashboard?.widgets.find((w) => w.id === widgetId);
      const widgetType = widget?.type || widgetId;
      bridge.openWidgetSettings?.(
        getWidgetManifest(widgetType)?.allowInstances ? widgetId : widgetType
      );
    },
    [bridge]
  );

  const handleLayoutChange = useCallback(
    (widgetId: string, layout: WidgetLayout) => {
      onDashboardUpdated?.(
        (latest) => {
          if (!latest.widgets.some((widget) => widget.id === widgetId))
            return latest;
          return {
            ...latest,
            widgets: latest.widgets.map((widget) =>
              widget.id === widgetId ? { ...widget, layout } : widget
            ),
          };
        },
        { profileId: dashboardProfileId, skipWindowRefresh: true }
      );
    },
    [onDashboardUpdated, dashboardProfileId]
  );

  const enabledForThisDisplay = useWidgetsForThisDisplay();

  // Gantry has a window of its own (see the #/gantry route in App.tsx), so
  // rendering it here too would put a second copy inside the overlay.
  const widgetsForThisDisplay = useMemo(
    () => enabledForThisDisplay.filter((widget) => !rendersInOwnWindow(widget)),
    [enabledForThisDisplay]
  );

  const siblingLayoutsByWidgetId = useMemo(() => {
    return new Map(
      widgetsForThisDisplay.map((widget) => [
        widget.id,
        widgetsForThisDisplay
          .filter((otherWidget) => otherWidget.id !== widget.id)
          .map((otherWidget) => otherWidget.layout),
      ])
    );
  }, [widgetsForThisDisplay]);

  if (!currentDashboard) {
    return null;
  }

  return (
    <div
      className={[
        'fixed inset-0 overflow-hidden pointer-events-none',
        editMode ? 'bg-blue-900/20' : '',
      ].join(' ')}
    >
      <SectorTimingUpdater
        enabled={widgetsForThisDisplay.some((widget) =>
          ['sectordelta', 'map', 'flatmap'].includes(widget.type || widget.id)
        )}
      />
      <PushToPassUpdater />
      <PitLapUpdater />
      {widgetsForThisDisplay.map((widget, index) => {
        // Transiently hidden via a per-widget hotkey — skip rendering.
        if (hiddenWidgetIds.has(widget.id)) {
          return null;
        }

        const WidgetComponent = getWidget(widget.type || widget.id);
        if (!WidgetComponent) {
          return null;
        }

        return (
          <WidgetContainer
            key={JSON.stringify([dashboardProfileId, widget.id])}
            widget={widget}
            siblingLayouts={siblingLayoutsByWidgetId.get(widget.id)}
            editMode={editMode}
            zIndex={index + 1}
            onLayoutChange={handleLayoutChange}
            onDisable={handleDisableWidget}
            onOpenSettings={handleOpenWidgetSettings}
          >
            {running || widget.alwaysEnabled ? (
              <ErrorBoundary
                label={`widget:${widget.type || widget.id}`}
                resetAfterMs={2000}
              >
                <WidgetRuntimeProvider widgetType={widget.type || widget.id}>
                  <WidgetInstanceProvider widget={widget}>
                    <WidgetComponent {...widget.config} />
                  </WidgetInstanceProvider>
                </WidgetRuntimeProvider>
              </ErrorBoundary>
            ) : null}
          </WidgetContainer>
        );
      })}

      {editMode && (
        <button
          onClick={handleExitEditMode}
          className="pointer-events-auto fixed top-12.5 left-1/2 -translate-x-1/2 z-[9999] flex items-center gap-2 px-3 py-2 bg-sky-500 hover:bg-sky-600 text-white rounded shadow-lg transition-colors cursor-pointer"
        >
          <XIcon size={18} weight="bold" />
          <span className="text-sm font-medium">Exit Edit Mode</span>
        </button>
      )}
    </div>
  );
});

OverlayContainer.displayName = 'OverlayContainer';
