import {
  memo,
  Profiler,
  useCallback,
  useMemo,
  useState,
  CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
import type { DashboardWidget, WidgetLayout } from '@irdashies/types';
import { WidgetScale } from '@irdashies/domain/widgetPresentation/WidgetScale';
import { useWidgetLayoutEditor } from './useWidgetLayoutEditor';
import { gestureScale, type ResizeAnchor } from './resizeScale';
import { ResizeHandles } from './ResizeHandle';
import { EdgeDistanceLabels } from './EdgeDistanceLabels';
import { useEdgeDistances } from './useEdgeDistances';
import { CenterGuide } from './CenterGuide';
import { displayCenterX } from './displayCenter';
import { getWidgetName } from '../../constants/widgetNames';
import { ResizeIcon, GearIcon, XIcon } from '@phosphor-icons/react';
import { useContainerOffset, useDashboard } from '@irdashies/context';
import { perfMetrics } from '@irdashies/utils/perfMetrics';
import { useT } from '@irdashies/i18n';

export interface WidgetContainerProps {
  widget: DashboardWidget;
  siblingLayouts?: WidgetLayout[];
  editMode: boolean;
  zIndex: number;
  /** scale is given when Resizing Scales Widgets changed it. */
  onLayoutChange: (
    widgetId: string,
    layout: WidgetLayout,
    scale?: number
  ) => void;
  onDisable?: (widgetId: string) => void;
  onOpenSettings?: (widgetId: string) => void;
  children: React.ReactNode;
}

export const WidgetContainer = memo(
  ({
    widget,
    siblingLayouts = [],
    editMode,
    zIndex,
    onLayoutChange,
    onDisable,
    onOpenSettings,
    children,
  }: WidgetContainerProps) => {
    const t = useT('settings');
    const { id, layout } = widget;
    const containerOffset = useContainerOffset();
    const { containerBoundsInfo, currentDashboard } = useDashboard();
    const pixelDistances =
      currentDashboard?.generalSettings?.editMode?.pixelDistances ?? false;
    const snapToGrid =
      currentDashboard?.generalSettings?.editMode?.snapToGrid ?? false;
    // Off unless chosen, so resizing keeps only changing a widget's area.
    const resizeScales =
      currentDashboard?.generalSettings?.editMode?.resizeScalesContent ?? false;
    const snapBounds =
      containerBoundsInfo?.displayBounds ?? containerBoundsInfo?.expected;
    const gridSnapOptions = useMemo(
      () =>
        snapToGrid
          ? {
              bounds: snapBounds,
              siblingLayouts,
            }
          : undefined,
      [snapToGrid, siblingLayouts, snapBounds]
    );

    // The size and scale when the current move or resize started. Part-way
    // saves update `layout` during a drag, so scaling is measured from here.
    const [anchor, setAnchor] = useState<ResizeAnchor>({
      layout,
      scale: widget.scale,
    });
    const handleLayoutChange = useCallback(
      (widgetId: string, next: WidgetLayout) => {
        if (resizeScales) {
          onLayoutChange(widgetId, next, gestureScale(anchor, next));
        } else {
          onLayoutChange(widgetId, next);
        }
      },
      [onLayoutChange, resizeScales, anchor]
    );

    const {
      displayedLayout,
      isInteracting,
      dragHandleProps,
      getResizeHandleProps,
      showCenterGuide,
    } = useWidgetLayoutEditor({
      id,
      layout,
      enabled: editMode,
      onLayoutChange: handleLayoutChange,
      snapOptions: gridSnapOptions,
      centerX: snapBounds ? displayCenterX(snapBounds) : undefined,
    });

    const [wasInteracting, setWasInteracting] = useState(isInteracting);
    if (isInteracting !== wasInteracting) {
      setWasInteracting(isInteracting);
      if (isInteracting) setAnchor({ layout, scale: widget.scale });
    }
    const edgeIndicatorFill = isInteracting ? '#38bdf8' : '#0ea5e9';
    const edgeDistances = useEdgeDistances(
      displayedLayout,
      editMode && pixelDistances
    );

    // Transform widget coordinates from screen space to container space
    // Widget coords assume primary display at (0,0), but container may span multiple displays
    // with negative origins (e.g., secondary monitor to the left at x=-1920).
    //
    // Note: Drag/resize hooks don't need offset adjustments because they work with deltas
    // (movement amounts), which are the same in both coordinate spaces. The saved widget
    // positions remain in screen space for logical consistency.
    const containerStyle: CSSProperties = {
      position: 'absolute',
      left: 0,
      top: 0,
      transform: `translate(${displayedLayout.x + containerOffset.x}px, ${displayedLayout.y + containerOffset.y}px)`,
      width: displayedLayout.width,
      height: displayedLayout.height,
      zIndex,
      pointerEvents: editMode ? 'auto' : 'none',
    };

    const widgetName = getWidgetName(id, t);

    return (
      <div style={containerStyle} data-widget-id={id}>
        <div className="w-full h-full pointer-events-none [contain:layout_style_paint]">
          <Profiler
            id={widget.type ?? id}
            onRender={(_id, _phase, actualDuration) => {
              if (actualDuration > 0)
                perfMetrics.recordRaw('widgetRender', actualDuration);
            }}
          >
            <WidgetScale
              corners={widget.corners}
              scale={
                resizeScales && isInteracting
                  ? gestureScale(anchor, displayedLayout)
                  : widget.scale
              }
            >
              {children}
            </WidgetScale>
          </Profiler>
        </div>

        {editMode && (
          <>
            <div
              {...dragHandleProps}
              className={[
                'absolute inset-0 border-2 border-sky-500',
                isInteracting ? 'border-sky-400' : 'animate-pulse-border',
              ].join(' ')}
            >
              <svg
                aria-hidden="true"
                className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-full pointer-events-none"
                width="10"
                height="6"
                viewBox="0 0 10 6"
              >
                <polygon points="5,0 0,6 10,6" fill={edgeIndicatorFill} />
              </svg>
              <svg
                aria-hidden="true"
                className="absolute bottom-0 left-1/2 -translate-x-1/2 translate-y-full pointer-events-none"
                width="10"
                height="6"
                viewBox="0 0 10 6"
              >
                <polygon points="5,6 0,0 10,0" fill={edgeIndicatorFill} />
              </svg>
              <svg
                aria-hidden="true"
                className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-full pointer-events-none"
                width="6"
                height="10"
                viewBox="0 0 6 10"
              >
                <polygon points="6,5 0,0 0,10" fill={edgeIndicatorFill} />
              </svg>
              <svg
                aria-hidden="true"
                className="absolute left-0 top-1/2 -translate-y-1/2 -translate-x-full pointer-events-none"
                width="6"
                height="10"
                viewBox="0 0 6 10"
              >
                <polygon points="0,5 6,0 6,10" fill={edgeIndicatorFill} />
              </svg>

              <div className="absolute top-0 right-0 py-1 px-2 bg-sky-500 text-white text-sm flex items-center gap-1 cursor-move">
                <ResizeIcon size={14} />
                <span>{widgetName}</span>
                {onOpenSettings && (
                  <button
                    className="p-0.5 hover:bg-sky-600 rounded"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => onOpenSettings(id)}
                    title={t('editMode.openSettings', { widget: widgetName })}
                    aria-label={t('editMode.openSettings', {
                      widget: widgetName,
                    })}
                  >
                    <GearIcon size={14} />
                  </button>
                )}
                {onDisable && (
                  <button
                    className="p-0.5 hover:bg-sky-600 rounded"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => onDisable(id)}
                    title={t('editMode.disableWidget', { widget: widgetName })}
                    aria-label={t('editMode.disableWidget', {
                      widget: widgetName,
                    })}
                  >
                    <XIcon size={14} />
                  </button>
                )}
              </div>
            </div>

            <ResizeHandles getResizeHandleProps={getResizeHandleProps} />

            {pixelDistances && edgeDistances && (
              <EdgeDistanceLabels distances={edgeDistances} />
            )}

            {/* The display's middle, while dragging near it. Portalled out:
                the transform on this container would otherwise make the
                fixed line relative to the widget rather than the window. */}
            {showCenterGuide &&
              snapBounds &&
              createPortal(
                <CenterGuide bounds={snapBounds} offset={containerOffset} />,
                document.body
              )}
          </>
        )}
      </div>
    );
  }
);

WidgetContainer.displayName = 'WidgetContainer';
