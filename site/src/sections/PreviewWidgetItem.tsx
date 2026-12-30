import { memo, Suspense, type ReactNode, type CSSProperties } from 'react';
import { ResizeIcon, GearIcon, XIcon } from '@phosphor-icons/react';
import { useDashboard, useGeneralSettings } from '@irdashies/context';
import { WidgetScale } from '@irdashies/domain/widgetPresentation/WidgetScale';
import { WidgetRuntimeProvider } from '@irdashies/frontend/widgetRuntime';
import gantryWidget from '@irdashies/frontend/components/Gantry/widget';
import {
  GantryDockHost,
  useGantryDock,
} from '@irdashies/frontend/components/GantryDock/GantryDockHost';
import { GantrySessionHoldProvider } from '@irdashies/frontend/components/Gantry/hooks/useGantrySessionHold';
import { WidgetErrorBoundary } from '../components/WidgetErrorBoundary';
import { useSiteT } from '../i18n/siteLanguage';
import {
  useWidgetLayoutEditor,
  ResizeHandles,
} from '@irdashies/frontend/components/WidgetContainer';

export interface WidgetPosition {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Wraps a widget in the overlay-window theme container.
 * Reads theme settings from the dashboard's generalSettings via useGeneralSettings,
 * mirroring the real ThemeManager behaviour.
 */
export function WidgetFrame({
  children,
  fit = 1,
}: {
  children: ReactNode;
  fit?: number;
}) {
  const generalSettings = useGeneralSettings();
  const fontSize = generalSettings?.fontSize ?? 'sm';
  const colorPalette = generalSettings?.colorPalette ?? 'default';
  const fontType = generalSettings?.fontType ?? 'lato';
  const fontWeight = generalSettings?.fontWeight ?? 'normal';

  return (
    <div
      className={[
        'overlay-window',
        `overlay-theme-${fontSize}`,
        `overlay-theme-color-${colorPalette}`,
        `overlay-theme-font-face-${fontType}`,
        `overlay-theme-font-weight-${fontWeight}`,
        'w-full h-full origin-top-left overflow-hidden',
      ].join(' ')}
      style={
        fit === 1
          ? undefined
          : {
              width: `${100 / fit}%`,
              height: `${100 / fit}%`,
              transform: `scale(${fit})`,
            }
      }
    >
      {children}
    </div>
  );
}

const Gantry = gantryWidget.component;

function PreviewGantry() {
  const dock = useGantryDock();
  return (
    <GantrySessionHoldProvider running>
      <Gantry
        dock={dock.panels.length ? <GantryDockHost dock={dock} /> : undefined}
      />
    </GantrySessionHoldProvider>
  );
}

/** Gantry's dock configuration must be resolved into content by its host. */
export function PreviewWidgetContent({
  widgetId,
  component: Component,
}: {
  widgetId: string;
  component: React.ComponentType<unknown>;
}) {
  const { currentDashboard } = useDashboard();
  const widget = currentDashboard?.widgets.find((item) => item.id === widgetId);
  return (
    <WidgetRuntimeProvider widgetType={widgetId}>
      <WidgetScale scale={widget?.scale}>
        {/* A texts file that loads hides only its own widget. */}
        <Suspense>
          {widgetId === 'gantry' ? (
            <PreviewGantry />
          ) : (
            <Component {...widget?.config} />
          )}
        </Suspense>
      </WidgetScale>
    </WidgetRuntimeProvider>
  );
}

/**
 * A single draggable/resizable widget in the preview canvas.
 */
export const PreviewWidgetItem = memo(function PreviewWidgetItem({
  widgetId,
  label,
  component: Component,
  position,
  fit,
  isSelected,
  onPositionChange,
  onSelect,
  onDisable,
  onOpenSettings,
}: {
  widgetId: string;
  label: string;
  component: React.ComponentType<unknown>;
  position: WidgetPosition;
  fit?: number;
  isSelected: boolean;
  onPositionChange: (id: string, pos: WidgetPosition) => void;
  onSelect: (id: string) => void;
  onDisable: (id: string) => void;
  onOpenSettings: (id: string) => void;
}) {
  const t = useSiteT();
  const {
    displayedLayout: localLayout,
    dragHandleProps,
    getResizeHandleProps,
  } = useWidgetLayoutEditor({
    id: widgetId,
    layout: position,
    enabled: true,
    onLayoutChange: onPositionChange,
  });

  const edgesOnly = widgetId === 'blindspotmonitor' && !isSelected;
  const containerStyle: CSSProperties = {
    position: 'absolute',
    left: localLayout.x,
    top: localLayout.y,
    width: localLayout.width,
    height: localLayout.height,
  };

  return (
    <div
      className={edgesOnly ? 'pointer-events-none' : 'pointer-events-auto'}
      style={containerStyle}
      data-widget-id={widgetId}
      data-race-widget={widgetId}
    >
      <div
        {...dragHandleProps}
        className="w-full h-full overflow-hidden text-white relative"
        onClick={(e) => {
          // Stop the click bubbling to the canvas, whose onClick clears the
          // selection — otherwise selecting a widget instantly deselects it.
          e.stopPropagation();
          onSelect(widgetId);
        }}
      >
        {/* Selection border */}
        {isSelected && (
          <div className="absolute inset-0 border-dashed border-2 border-sky-500 pointer-events-none z-20 flex items-start justify-end p-2">
            <div className="flex items-center gap-2 bg-sky-500 text-white text-sm font-semibold px-2 py-1 rounded pointer-events-auto cursor-move">
              <ResizeIcon size={14} />
              <span>{label}</span>
              <button
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenSettings(widgetId);
                }}
                className="ml-1 hover:bg-sky-600 rounded p-0.5 transition-colors"
                title={t('race.widgetSettings.tooltip')}
              >
                <GearIcon size={14} />
              </button>
              <button
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onDisable(widgetId);
                }}
                className="hover:bg-sky-600 rounded p-0.5 transition-colors"
                title={t('race.disableWidget.tooltip')}
              >
                <XIcon size={14} />
              </button>
            </div>
          </div>
        )}
        {/* Widget content */}
        <WidgetFrame fit={fit}>
          <WidgetErrorBoundary widgetName={label}>
            {/* Same wrapper the app uses in OverlayContainer: without it,
                useWidgetChannelRate finds no definition and every
                channelRates/ratePreset override silently degrades to the
                registry default (e.g. Input's 60Hz trace drops to 25Hz). */}
            <PreviewWidgetContent widgetId={widgetId} component={Component} />
          </WidgetErrorBoundary>
        </WidgetFrame>
        {/* Keep the space between the two blind spot indicators click-through. */}
        {edgesOnly && (
          <>
            <div className="pointer-events-auto absolute inset-y-0 left-0 w-6" />
            <div className="pointer-events-auto absolute inset-y-0 right-0 w-6" />
          </>
        )}
      </div>

      <ResizeHandles getResizeHandleProps={getResizeHandleProps} />
    </div>
  );
});
