import {
  useCallback,
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  ArrowCounterClockwise,
  ArrowsIn,
  ArrowsOut,
  CaretDown,
  Check,
} from '@phosphor-icons/react';
import { WIDGET_MAP } from '@irdashies/frontend/WidgetIndex';
import { WIDGET_NAMES } from '@irdashies/frontend/constants/widgetNames';
import { DashboardProvider, useDashboard } from '@irdashies/context';
import {
  defaultDashboard,
  getWidgetDefaultConfig,
  type WidgetId,
} from '@irdashies/types';
import { EXCLUDED_RACE_WIDGETS } from '../utils/previewWidgets';
import { DashboardReady } from '../components/DashboardReady';
import {
  PreviewSettingsButton,
  type PreviewSettingsRequest,
} from '../components/PreviewSettingsPanel';
import { WidgetErrorBoundary } from '../components/WidgetErrorBoundary';
import { createPreviewDashboardBridge } from '@irdashies/domain/widgetPreview/dashboardBridge';
import { RacePreview } from './RacePreview';
import { useExpandedPreview } from '../utils/useExpandedPreview';
import {
  PreviewWidgetContent,
  PreviewWidgetItem,
  WidgetFrame,
  type WidgetPosition,
} from './PreviewWidgetItem';

const compactMedia = window.matchMedia('(max-width: 1023px)');
const subscribeCompact = (cb: () => void) => {
  compactMedia.addEventListener('change', cb);
  return () => compactMedia.removeEventListener('change', cb);
};
const getCompactSnapshot = () => compactMedia.matches;

// At the site's 1280px limit, native 1080p and 1440p overlays would
// render at 67% and 50%. Keep a 60% floor until the player expands.
const EMBEDDED_FIT = 0.6;
const raceSizes = {
  relative: [402, 300],
  map: [330, 195],
  input: [396, 94],
  radar: [264, 264],
  fastercarsfrombehind: [332, 126],
  slowcarahead: [340, 44],
  blindspotmonitor: [1248, 162],
} satisfies Partial<Record<WidgetId, [number, number]>>;

type RaceWidget = keyof typeof raceSizes;

// Portrait keeps the replay clear and offers Standings in the widget picker.
const compactLayout = {
  standings: undefined,
  map: [446, 8, 186, 110],
  relative: [230, 368, 402, 300],
  input: [122, 258, 396, 94],
  radar: [8, 398, 214, 214],
  fastercarsfrombehind: [8, 8, 272, 106],
  slowcarahead: [190, 114, 260, 42],
  blindspotmonitor: [8, 158, 624, 90],
} satisfies Record<RaceWidget | 'standings', number[] | undefined>;

const widgets = defaultDashboard.widgets.map((widget) => {
  if (widget.id === 'radar')
    return {
      ...widget,
      enabled: true,
      config: { ...getWidgetDefaultConfig('radar'), autoHide: false },
    };
  if (widget.id === 'standings') {
    const config = getWidgetDefaultConfig('standings');
    return {
      ...widget,
      enabled: true,
      config: {
        ...config,
        stylingOptions: {
          ...config.stylingOptions,
          columnHeaders: { enabled: true },
        },
        iratingChange: { ...config.iratingChange, enabled: false },
        positionChange: { enabled: true },
        driverStandings: {
          ...config.driverStandings,
          buffer: 2,
          numNonClassDrivers: 1,
          minPlayerClassDrivers: 5,
          numTopDrivers: 1,
        },
      },
    };
  }
  return { ...widget, enabled: Object.hasOwn(raceSizes, widget.id) };
});

const raceDashboard = { ...defaultDashboard, widgets };

const FEATURED_WIDGETS = [
  'standings',
  'relative',
  'input',
  'map',
  'fuel',
  'radar',
  'laptrace',
];
const PAD = 20;

const AVAILABLE_WIDGETS = (Object.keys(WIDGET_MAP) as WidgetId[])
  .filter((id) => !EXCLUDED_RACE_WIDGETS.has(id))
  .map((id) => ({
    id,
    label: WIDGET_NAMES[id],
    component: WIDGET_MAP[id] as React.ComponentType<unknown>,
  }));

function getDefaultSize(widgetId: string) {
  if (widgetId === 'gantry') return { width: 1000, height: 560 };
  const widget = defaultDashboard.widgets.find((w) => w.id === widgetId);
  return {
    width: widget?.layout?.width ?? 300,
    height: widget?.layout?.height ?? 200,
  };
}

function buildDefaultPositions(canvasW: number, canvasH: number, fit: number) {
  const pad = PAD * fit;
  const positions: Record<string, WidgetPosition> = Object.fromEntries(
    AVAILABLE_WIDGETS.map(({ id }) => {
      const size = getDefaultSize(id);
      const [width, height] = Object.hasOwn(raceSizes, id)
        ? raceSizes[id as RaceWidget]
        : [size.width, size.height];
      return [
        id,
        {
          x: pad,
          y: pad,
          width: Math.min(width * fit, canvasW - 2 * pad),
          height: Math.min(height * fit, canvasH - 2 * pad),
        },
      ];
    })
  );
  const {
    relative,
    map,
    input,
    radar,
    standings,
    blindspotmonitor,
    fastercarsfrombehind,
    slowcarahead,
  } = positions;
  relative.x = canvasW - relative.width - pad;
  relative.y = canvasH - relative.height;
  map.x = canvasW - map.width - pad;
  input.x = (canvasW - input.width) / 2;
  input.y = canvasH - input.height - pad;
  radar.y = canvasH - radar.height - pad;
  standings.height = Math.min(standings.height, radar.y - 2 * pad);
  fastercarsfrombehind.x = (canvasW - fastercarsfrombehind.width) / 2;
  slowcarahead.x = (canvasW - slowcarahead.width) / 2;
  slowcarahead.y = fastercarsfrombehind.height + 2 * pad;
  blindspotmonitor.width = canvasW - 2 * pad;
  blindspotmonitor.y = (canvasH - blindspotmonitor.height) / 2;
  return positions;
}

export function LivePreview() {
  // The dashboard and its edits outlive each clip's telemetry runtime.
  const [bridge] = useState(
    () =>
      createPreviewDashboardBridge(raceDashboard, {
        demoMode: false,
        simulator: 'iracing',
        // Opt in to local dashboard edits without persisting them.
        onSave: () => undefined,
      }).bridge
  );
  return (
    <section
      className="relative py-8 px-4 sm:px-6"
      aria-labelledby="race-heading"
    >
      <div className="mx-auto w-full max-w-7xl mb-4">
        <h2
          id="race-heading"
          className="text-2xl md:text-3xl font-black uppercase tracking-tight"
        >
          See It In <span className="text-red-600">Action</span>
        </h2>
        <p className="text-sm text-slate-400 mt-1">
          Road Atlanta · Ferrari 296 GT3 · Recorded iRacing telemetry
        </p>
      </div>
      <DashboardProvider bridge={bridge}>
        <DashboardReady>
          <PreviewEditor />
        </DashboardReady>
      </DashboardProvider>
    </section>
  );
}

function PreviewEditor() {
  const { expanded, toggleExpanded } = useExpandedPreview();
  const compact = useSyncExternalStore(subscribeCompact, getCompactSnapshot);
  const { currentDashboard, onDashboardUpdated, bridge } = useDashboard();
  const activeWidgets = useMemo(
    () =>
      new Set(
        currentDashboard?.widgets
          .filter((w) => w.enabled)
          .map((w) => w.type ?? w.id)
      ),
    [currentDashboard]
  );
  const [compactWidget, setCompactWidget] = useState('');
  // Recorders follow dashboard enablement. Limit them to the selected mobile
  // widget and restore the desktop layout when the selection ends.
  useLayoutEffect(() => {
    if (!compact || !compactWidget) return;
    const previous = bridge.getCurrentDashboard();
    if (!previous) return;
    bridge.saveDashboard({
      ...previous,
      widgets: previous.widgets.map((widget) => ({
        ...widget,
        enabled: widget.id === compactWidget,
      })),
    });
    return () => {
      bridge.saveDashboard(previous);
    };
  }, [bridge, compact, compactWidget]);
  const [canvasSize, setCanvasSize] = useState({ width: 1280, height: 720 });
  const videoScale = canvasSize.width / 1280;
  // A short landscape viewport still needs room for all three instruments.
  const fit = Math.min(
    1,
    videoScale,
    Math.max(EMBEDDED_FIT, videoScale * EMBEDDED_FIT)
  );
  const [edits, setEdits] = useState<Record<string, WidgetPosition>>({});
  const positions = useMemo(() => {
    const defaults = buildDefaultPositions(
      canvasSize.width,
      canvasSize.height,
      fit
    );
    for (const [id, position] of Object.entries(edits)) {
      const width = Math.min(position.width * fit, canvasSize.width);
      const height = Math.min(position.height * fit, canvasSize.height);
      defaults[id] = {
        width,
        height,
        x: Math.max(
          0,
          Math.min(
            position.x * (canvasSize.width - width),
            canvasSize.width - width
          )
        ),
        y: Math.max(
          0,
          Math.min(
            position.y * (canvasSize.height - height),
            canvasSize.height - height
          )
        ),
      };
    }
    return defaults;
  }, [canvasSize, edits, fit]);
  const [selectedWidget, setSelectedWidget] = useState<string | null>(null);
  const [settingsRequest, setSettingsRequest] =
    useState<PreviewSettingsRequest | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setCanvasSize({ width, height });
    });
    if (canvasRef.current) observer.observe(canvasRef.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !menuRef.current?.contains(event.target)
      ) {
        if (menuRef.current) menuRef.current.open = false;
      }
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);

  const toggleWidget = useCallback(
    (id: string) => {
      onDashboardUpdated?.((dashboard) => ({
        ...dashboard,
        widgets: dashboard.widgets.map((w) =>
          (w.type ?? w.id) === id ? { ...w, enabled: !w.enabled } : w
        ),
      }));
      setSelectedWidget(null);
    },
    [onDashboardUpdated]
  );
  const reset = () => {
    onDashboardUpdated?.(raceDashboard);
    setCompactWidget('');
    setEdits({});
    setSelectedWidget(null);
    setSettingsRequest(null);
  };

  const handlePositionChange = useCallback(
    (id: string, position: WidgetPosition) => {
      // Keep the same alignment when switching to and from fullscreen.
      setEdits((previous) => ({
        ...previous,
        [id]: {
          x: position.x / Math.max(1, canvasSize.width - position.width),
          y: position.y / Math.max(1, canvasSize.height - position.height),
          width: position.width / fit,
          height: position.height / fit,
        },
      }));
    },
    [canvasSize, fit]
  );
  const handleSelect = useCallback((id: string) => setSelectedWidget(id), []);
  const handleOpenSettings = useCallback(
    (id: string) => setSettingsRequest({ widgetId: id }),
    []
  );

  const singleWidget = AVAILABLE_WIDGETS.find((w) => w.id === compactWidget);
  const singleSize = getDefaultSize(compactWidget);
  const singleScale = Math.min(
    1,
    (canvasSize.width - 24) / singleSize.width,
    (canvasSize.height - 24) / singleSize.height
  );

  const stacked =
    compact &&
    !compactWidget &&
    canvasSize.width < 720 &&
    (!expanded || window.innerHeight > window.innerWidth);
  const mobileFit = stacked ? canvasSize.width / 640 : 1;
  return (
    <div
      className={
        expanded
          ? 'fixed inset-0 z-60 flex h-dvh w-full flex-col bg-black'
          : 'mx-auto w-full max-w-7xl border border-slate-700/50 rounded-sm'
      }
    >
      <div className="relative z-30 flex shrink-0 flex-wrap items-center gap-1.5 px-2 py-1 bg-slate-900 rounded-t-sm border-b border-slate-700/50">
        {compact ? (
          <label className="min-w-0 flex-1 flex items-center gap-2 text-sm text-slate-300">
            Widget
            <select
              value={compactWidget}
              onChange={(event) => setCompactWidget(event.target.value)}
              className="min-w-0 flex-1 rounded-sm bg-slate-800 border border-slate-600 px-2 py-1 text-base text-white"
            >
              <option value="">Race layout</option>
              {AVAILABLE_WIDGETS.map((widget) => (
                <option key={widget.id} value={widget.id}>
                  {widget.label}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <>
            <div
              role="group"
              aria-label="Featured widgets"
              className="flex flex-wrap flex-1 gap-1.5"
            >
              {AVAILABLE_WIDGETS.filter((widget) =>
                FEATURED_WIDGETS.includes(widget.id)
              ).map((widget) => (
                <button
                  key={widget.id}
                  aria-pressed={activeWidgets.has(widget.id)}
                  onClick={() => toggleWidget(widget.id)}
                  className={[
                    'rounded-sm border px-2 py-1 text-xs font-bold transition-colors',
                    activeWidgets.has(widget.id)
                      ? 'border-red-600/60 bg-red-600/15 text-white'
                      : 'border-slate-700 text-slate-300 hover:bg-slate-800',
                  ].join(' ')}
                >
                  {widget.label}
                </button>
              ))}
            </div>
            <details
              ref={menuRef}
              className="relative"
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.currentTarget.open = false;
                  event.currentTarget.querySelector('summary')?.focus();
                }
              }}
            >
              <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-bold text-slate-300 hover:text-white px-2 py-1.5">
                All widgets <CaretDown size={14} />
              </summary>
              <div className="absolute right-0 top-full mt-2 w-72 max-h-96 overflow-y-auto rounded-sm border border-slate-600 bg-slate-900 p-2 shadow-xl">
                {AVAILABLE_WIDGETS.map((widget) => (
                  <button
                    key={widget.id}
                    aria-pressed={activeWidgets.has(widget.id)}
                    onClick={() => toggleWidget(widget.id)}
                    className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-left text-sm text-slate-300 hover:bg-slate-800 hover:text-white"
                  >
                    <Check
                      size={14}
                      className={
                        activeWidgets.has(widget.id)
                          ? 'text-red-500'
                          : 'invisible'
                      }
                    />
                    {widget.label}
                  </button>
                ))}
              </div>
            </details>
            <PreviewSettingsButton
              defaultWidget={
                selectedWidget ??
                (activeWidgets.has('relative')
                  ? 'relative'
                  : activeWidgets.values().next().value)
              }
              openRequest={settingsRequest}
              onClose={() => setSettingsRequest(null)}
            />
          </>
        )}
        <button
          onClick={reset}
          aria-label="Reset preview layout"
          title="Reset preview layout"
          className="p-1.5 text-slate-400 hover:text-white"
        >
          <ArrowCounterClockwise size={18} />
        </button>
        <button
          onClick={toggleExpanded}
          aria-label={expanded ? 'Exit fullscreen preview' : 'Expand preview'}
          aria-pressed={expanded}
          title={expanded ? 'Exit fullscreen preview (Esc)' : 'Expand preview'}
          className="p-1.5 text-slate-400 hover:text-white"
        >
          {expanded ? <ArrowsIn size={18} /> : <ArrowsOut size={18} />}
        </button>
      </div>

      <RacePreview
        canvasRef={canvasRef}
        expanded={expanded}
        stacked={stacked}
        clearSelection={() => setSelectedWidget(null)}
      >
        {compact && !singleWidget ? (
          <div
            className="absolute origin-top-left text-white"
            style={{
              transform: `scale(${mobileFit})`,
            }}
          >
            {Object.entries(compactLayout).map(([id, mobile]) => {
              if (!activeWidgets.has(id) || (stacked && !mobile)) return null;
              const { x, y, width, height } = positions[id];
              const [left, top, w, h] =
                stacked && mobile ? mobile : [x, y, width, height];
              return (
                <div
                  key={id}
                  data-race-widget={id}
                  className="absolute"
                  style={{ left, top, width: w, height: h }}
                >
                  <WidgetFrame fit={stacked ? 1 : fit}>
                    <WidgetErrorBoundary widgetName={id}>
                      <PreviewWidgetContent
                        widgetId={id}
                        component={
                          WIDGET_MAP[
                            id as WidgetId
                          ] as React.ComponentType<unknown>
                        }
                      />
                    </WidgetErrorBoundary>
                  </WidgetFrame>
                </div>
              );
            })}
          </div>
        ) : compact ? (
          singleWidget && (
            <div
              data-preview-widget={singleWidget.id}
              className="absolute origin-top-left"
              style={{
                width: singleSize.width,
                height: singleSize.height,
                left: (canvasSize.width - singleSize.width * singleScale) / 2,
                top: 12,
                transform: `scale(${singleScale})`,
              }}
            >
              <WidgetFrame>
                <WidgetErrorBoundary widgetName={singleWidget.label}>
                  <PreviewWidgetContent
                    widgetId={singleWidget.id}
                    component={singleWidget.component}
                  />
                </WidgetErrorBoundary>
              </WidgetFrame>
            </div>
          )
        ) : (
          AVAILABLE_WIDGETS.filter((widget) =>
            activeWidgets.has(widget.id)
          ).map((widget) => (
            <PreviewWidgetItem
              key={widget.id}
              widgetId={widget.id}
              label={widget.label}
              component={widget.component}
              position={positions[widget.id]}
              fit={fit}
              isSelected={selectedWidget === widget.id}
              onPositionChange={handlePositionChange}
              onSelect={handleSelect}
              onDisable={toggleWidget}
              onOpenSettings={handleOpenSettings}
            />
          ))
        )}
      </RacePreview>
    </div>
  );
}
