import { useState, useMemo, useCallback, memo, CSSProperties } from 'react';
import {
  useActiveSimulator,
  useDashboard,
  useSimWidgetSupport,
  useHiddenWidgetIds,
  isGantryOnly,
} from '@irdashies/context';
import { getWidget } from '../../WidgetIndex';
import { getWidgetName } from '../../constants/widgetNames';
import { ResizeIcon, XIcon } from '@phosphor-icons/react';
import type { DashboardWidget, WidgetLayout } from '@irdashies/types';
import { isWidgetDisabledForSim } from '@irdashies/types';
import { useWidgetLayoutEditor } from '../WidgetContainer/useWidgetLayoutEditor';
import { ResizeHandles } from '../WidgetContainer/ResizeHandle';
import { WidgetRuntimeProvider } from '../../widgetRuntime';
import { WidgetScale } from '@irdashies/domain/widgetPresentation/WidgetScale';
import { WidgetInstanceProvider } from '@irdashies/domain/widgetInstance';

interface DashboardWidgetItemProps {
  widget: DashboardWidget;
  position: WidgetLayout;
  showBorder: boolean;
  onPositionChange: (widgetId: string, position: WidgetLayout) => void;
  onClick: (widgetId: string) => void;
  onCloseBorder: () => void;
}

const DashboardWidgetItem = memo(
  ({
    widget,
    position,
    showBorder,
    onPositionChange,
    onClick,
    onCloseBorder,
  }: DashboardWidgetItemProps) => {
    const {
      displayedLayout: localLayout,
      dragHandleProps,
      getResizeHandleProps,
    } = useWidgetLayoutEditor({
      id: widget.id,
      layout: position,
      enabled: true,
      onLayoutChange: onPositionChange,
    });
    const WidgetComponent = getWidget(widget.type || widget.id);
    if (!WidgetComponent) {
      return null;
    }

    const widgetName = getWidgetName(widget.id);

    const containerStyle: CSSProperties = {
      position: 'absolute',
      left: localLayout.x,
      top: localLayout.y,
      width: localLayout.width,
      height: localLayout.height,
    };

    return (
      <div style={containerStyle} data-widget-id={widget.id}>
        <div
          {...dragHandleProps}
          className="w-full h-full overflow-hidden text-white relative"
          onClick={() => onClick(widget.id)}
        >
          {showBorder && (
            <div className="absolute inset-0 border-dashed border-2 border-sky-500 pointer-events-none z-20 flex items-start justify-end p-2">
              <div className="flex items-center gap-2 bg-sky-500 text-white text-sm font-semibold px-2 py-1 rounded">
                <ResizeIcon size={16} />
                <span>{widgetName}</span>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseBorder();
                  }}
                  className="pointer-events-auto ml-2 hover:bg-sky-600 rounded p-1 transition-colors"
                  title="Close"
                >
                  <XIcon size={16} />
                </button>
              </div>
            </div>
          )}
          <div
            className="w-full h-full p-2"
            style={{
              overflow: 'auto',
              scrollbarWidth: 'none',
              msOverflowStyle: 'none',
              paddingTop: '8px',
            }}
          >
            <style>{`
              .widget-content::-webkit-scrollbar {
                display: none;
              }
            `}</style>
            <div className="widget-content w-full h-full">
              <WidgetRuntimeProvider widgetType={widget.type || widget.id}>
                <WidgetScale scale={widget.scale}>
                  <WidgetInstanceProvider widget={widget}>
                    <WidgetComponent {...widget.config} />
                  </WidgetInstanceProvider>
                </WidgetScale>
              </WidgetRuntimeProvider>
            </div>
          </div>
        </div>

        <ResizeHandles getResizeHandleProps={getResizeHandleProps} />
      </div>
    );
  }
);

DashboardWidgetItem.displayName = 'DashboardWidgetItem';

interface SoloWidgetViewProps {
  widgetId: string;
  widgets: DashboardWidget[];
}

/**
 * A single widget filling the window, with none of the edit-mode chrome.
 *
 * Drag handles, resize handles and the click-to-outline border are all
 * deliberately absent: the host window is the frame here, so position and size
 * are set by whatever is showing the page rather than saved to the dashboard.
 */
const SoloWidgetView = ({ widgetId, widgets }: SoloWidgetViewProps) => {
  const widget = useMemo(
    () => widgets.find((w) => w.id === widgetId),
    [widgets, widgetId]
  );

  const WidgetComponent = widget
    ? getWidget(widget.type || widget.id)
    : undefined;
  const hiddenWidgetIds = useHiddenWidgetIds();

  if (!widget || !WidgetComponent) {
    return (
      <div className="flex items-center justify-center h-screen bg-slate-900 text-white">
        <div className="text-center">
          <div className="text-xl mb-2">Unknown widget</div>
          <div className="text-sm text-gray-400">
            This profile has no widget called &quot;{widgetId}&quot;
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="w-full h-screen overflow-hidden"
      style={{ background: 'transparent' }}
      data-widget-id={widget.id}
    >
      <div className="w-full h-full overflow-hidden text-white">
        {/* Hidden by its hotkey; the page stays up so the source keeps its slot. */}
        {!hiddenWidgetIds.has(widget.id) && (
          <WidgetRuntimeProvider widgetType={widget.type || widget.id}>
            <WidgetScale scale={widget.scale}>
              <WidgetInstanceProvider widget={widget}>
                <WidgetComponent {...widget.config} />
              </WidgetInstanceProvider>
            </WidgetScale>
          </WidgetRuntimeProvider>
        )}
      </div>
    </div>
  );
};

SoloWidgetView.displayName = 'SoloWidgetView';

interface DashboardViewProps {
  /**
   * Draw only this widget, filling the window, instead of the whole dashboard.
   *
   * Comes from the `widget` URL parameter behind /widget/<id>. A widget named
   * this way renders even when it is disabled for the desktop overlays: the URL
   * is an explicit request for it, and a VR overlay host is a separate surface
   * from the screen.
   */
  soloWidgetId?: string;
}

export const DashboardView = ({ soloWidgetId }: DashboardViewProps = {}) => {
  const {
    currentDashboard,
    currentProfile,
    dashboardProfileId,
    onDashboardUpdated,
  } = useDashboard();
  const simulator = useActiveSimulator();
  const simWidgetSupport = useSimWidgetSupport();
  // Per-widget hotkeys, so a commentator can switch widgets on the stream.
  const hiddenWidgetIds = useHiddenWidgetIds();
  const cascade = useMemo(
    () => ({ profileId: dashboardProfileId, reservedSlots: new Set<string>() }),
    [dashboardProfileId]
  );
  const [showBorderForWidget, setShowBorderForWidget] = useState<string | null>(
    null
  );
  const handleWidgetClick = useCallback((widgetId: string) => {
    setShowBorderForWidget(widgetId);
  }, []);

  const handleCloseBorder = useCallback(() => {
    setShowBorderForWidget(null);
  }, []);

  // Filter enabled widgets and deduplicate by ID. A widget the running sim
  // cannot support is dropped here too, so it behaves exactly as if it were
  // switched off -- without touching the user's saved enabled setting.
  const enabledWidgets = useMemo(() => {
    if (!currentDashboard?.widgets) {
      return [];
    }
    const seen = new Set<string>();
    const filtered = currentDashboard.widgets.filter((w) => {
      if (!w.enabled || isGantryOnly(w) || seen.has(w.id)) return false;
      if (isWidgetDisabledForSim(simWidgetSupport, w.type ?? w.id, simulator))
        return false;
      seen.add(w.id);
      return true;
    });
    return filtered;
  }, [currentDashboard, simulator, simWidgetSupport]);

  const initialPositions = useMemo(() => {
    if (!currentDashboard) return {};

    const positions: Record<string, WidgetLayout> = {};
    let offsetX = 20;
    let offsetY = 20;

    enabledWidgets.forEach((widget) => {
      const widgetConfig = widget.config as Record<string, unknown>;
      const browserPos = widgetConfig?.browserPosition as
        WidgetLayout | undefined;

      const hasPosition = browserPos && typeof browserPos.x === 'number';
      if (hasPosition) {
        positions[widget.id] = browserPos;
      } else {
        positions[widget.id] = {
          x: offsetX,
          y: offsetY,
          width: widget.layout?.width ?? 400,
          height: widget.layout?.height ?? 300,
        };
      }

      if (!hasPosition || cascade.reservedSlots.has(widget.id)) {
        offsetX += 30;
        offsetY += 30;

        if (offsetY > 500) {
          offsetX += 450;
          offsetY = 20;
        }
      }
    });

    return positions;
  }, [currentDashboard, enabledWidgets, cascade]);

  const handlePositionChange = useCallback(
    (widgetId: string, position: WidgetLayout) => {
      const widget = currentDashboard?.widgets.find(
        (item) => item.id === widgetId
      );
      if (!widget || !cascade.profileId) return;
      if (
        typeof (widget.config?.browserPosition as WidgetLayout | undefined)
          ?.x !== 'number'
      )
        cascade.reservedSlots.add(widgetId);
      onDashboardUpdated?.(
        (latest) => {
          if (!latest.widgets.some((item) => item.id === widgetId))
            return latest;
          return {
            ...latest,
            widgets: latest.widgets.map((item) =>
              item.id === widgetId
                ? {
                    ...item,
                    config: { ...item.config, browserPosition: position },
                  }
                : item
            ),
          };
        },
        { profileId: cascade.profileId }
      );
    },
    [currentDashboard, cascade, onDashboardUpdated]
  );

  if (!currentDashboard || !currentProfile) {
    return (
      <div className="flex items-center justify-center h-screen bg-slate-900 text-white">
        <div className="text-center">
          <div className="text-xl">Loading dashboard...</div>
        </div>
      </div>
    );
  }

  if (soloWidgetId) {
    return (
      <SoloWidgetView
        widgetId={soloWidgetId}
        widgets={currentDashboard.widgets ?? []}
      />
    );
  }

  return (
    <div
      className="w-full h-screen overflow-hidden relative"
      style={{ background: 'transparent' }}
    >
      {enabledWidgets.map((widget) => {
        // Hidden by its hotkey; skipped here so the cascade of unsaved
        // positions does not shift.
        if (hiddenWidgetIds.has(widget.id)) return null;
        const position = initialPositions[widget.id];
        if (!position) return null;

        return (
          <DashboardWidgetItem
            key={JSON.stringify([dashboardProfileId, widget.id])}
            widget={widget}
            position={position}
            showBorder={showBorderForWidget === widget.id}
            onPositionChange={handlePositionChange}
            onClick={handleWidgetClick}
            onCloseBorder={handleCloseBorder}
          />
        );
      })}

      {enabledWidgets.length === 0 && (
        <div className="flex items-center justify-center h-full">
          <div className="text-center text-gray-400">
            <div className="text-xl mb-2">No overlays enabled</div>
            <div className="text-sm">
              Enable overlays in Settings to see them here
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
