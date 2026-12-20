import {
  useCallback,
  useEffect,
  useMemo,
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
import { EXCLUDED_WIDGETS } from '../utils/previewWidgets';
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

const layout = {
  relative: [858, 428, 402, 292],
  map: [930, 16, 330, 195],
  input: [442, 606, 396, 94],
  radar: [20, 436, 264, 264],
  fastercarsfrombehind: [474, 24, 332, 126],
  slowcarahead: [470, 165, 340, 44],
  blindspotmonitor: [16, 232, 1248, 162],
} satisfies Partial<Record<WidgetId, number[]>>;

type RaceWidget = keyof typeof layout;

// On phones the seven-row Relative and Radar sit below the cockpit.
const compactLayout = {
  map: [446, 8, 186, 110],
  relative: [230, 368, 402, 300],
  input: [122, 258, 396, 94],
  radar: [8, 398, 214, 214],
  fastercarsfrombehind: [8, 8, 272, 106],
  slowcarahead: [190, 114, 260, 42],
  blindspotmonitor: [8, 158, 624, 90],
} satisfies Record<RaceWidget, number[]>;

const widgets = defaultDashboard.widgets.map((widget) => {
  if (widget.id === 'radar')
    return {
      ...widget,
      enabled: true,
      config: { ...getWidgetDefaultConfig('radar'), autoHide: false },
    };
  return { ...widget, enabled: Object.hasOwn(layout, widget.id) };
});

const raceDashboard = { ...defaultDashboard, widgets };

const FEATURED_WIDGETS = [
  'relative',
  'input',
  'map',
  'fuel',
  'radar',
  'laptrace',
];
const PAD = 20;

const AVAILABLE_WIDGETS = (Object.keys(WIDGET_MAP) as WidgetId[])
  .filter((id) => !EXCLUDED_WIDGETS.has(id))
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

function buildDefaultPositions(canvasW: number, canvasH: number) {
  const positions: Record<string, WidgetPosition> = Object.fromEntries(
    AVAILABLE_WIDGETS.map((widget) => {
      const size = getDefaultSize(widget.id);
      return [
        widget.id,
        {
          x: PAD,
          y: PAD,
          width: Math.min(size.width, canvasW - PAD * 2),
          height: Math.min(size.height, canvasH - PAD * 2),
        },
      ];
    })
  );

  const relative = positions.relative;
  const scale = Math.min(1, canvasW / 1280);
  for (const [id, [x, y, width, height]] of Object.entries(layout)) {
    positions[id] = {
      x: (x * canvasW) / 1280,
      y: (y * canvasH) / 720,
      width: width * scale,
      height: height * scale,
    };
  }
  positions.relative = {
    ...relative,
    x: canvasW - relative.width - PAD,
    y: canvasH - relative.height,
  };
  positions.input.x = Math.min(
    (canvasW - positions.input.width) / 2,
    positions.relative.x - positions.input.width - PAD
  );
  positions.input.y = canvasH - positions.input.height - PAD;
  positions.radar.x = PAD;
  positions.radar.y = canvasH - positions.radar.height - PAD;
  positions.map.x = canvasW - positions.map.width - PAD;
  positions.blindspotmonitor.width = canvasW - 2 * PAD;
  return positions;
}

export function LivePreview() {
  // The dashboard and its edits outlive each clip's telemetry runtime.
  const [bridge] = useState(
    () =>
      createPreviewDashboardBridge(raceDashboard, {
        demoMode: false,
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
  const { currentDashboard, onDashboardUpdated } = useDashboard();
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
  const [canvasSize, setCanvasSize] = useState({ width: 1280, height: 720 });
  const [edits, setEdits] = useState<Record<string, WidgetPosition>>({});
  const positions = useMemo(() => {
    const defaults = buildDefaultPositions(canvasSize.width, canvasSize.height);
    for (const [id, position] of Object.entries(edits)) {
      const width = Math.min(position.width, canvasSize.width);
      const height = Math.min(position.height, canvasSize.height);
      defaults[id] = {
        width,
        height,
        x: Math.max(0, Math.min(position.x, canvasSize.width - width)),
        y: Math.max(0, Math.min(position.y, canvasSize.height - height)),
      };
    }
    return defaults;
  }, [canvasSize, edits]);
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
      setEdits((previous) => ({ ...previous, [id]: position }));
    },
    []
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
  const designWidth = stacked ? 640 : 1280;
  return (
    <div
      className={
        expanded
          ? 'fixed inset-0 z-60 flex h-dvh w-full flex-col justify-center bg-black'
          : 'mx-auto w-full max-w-7xl border border-slate-700/50 rounded-sm'
      }
    >
      <div className="relative z-30 flex shrink-0 flex-wrap items-center gap-3 p-3 bg-slate-900 rounded-t-sm border-b border-slate-700/50">
        {compact ? (
          <label className="min-w-0 flex-1 flex items-center gap-3 text-sm text-slate-300">
            Widget
            <select
              value={compactWidget}
              onChange={(event) => setCompactWidget(event.target.value)}
              className="min-w-0 flex-1 rounded-sm bg-slate-800 border border-slate-600 px-3 py-2 text-white"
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
              className="flex flex-wrap flex-1 gap-2"
            >
              {AVAILABLE_WIDGETS.filter((widget) =>
                FEATURED_WIDGETS.includes(widget.id)
              ).map((widget) => (
                <button
                  key={widget.id}
                  aria-pressed={activeWidgets.has(widget.id)}
                  onClick={() => toggleWidget(widget.id)}
                  className={[
                    'rounded-sm border px-3 py-1.5 text-xs font-bold transition-colors',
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
              <summary className="flex cursor-pointer list-none items-center gap-2 text-xs font-bold text-slate-300 hover:text-white px-2 py-2">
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
          className="p-2 text-slate-400 hover:text-white"
        >
          <ArrowCounterClockwise size={18} />
        </button>
        <button
          onClick={toggleExpanded}
          aria-label={expanded ? 'Exit fullscreen preview' : 'Expand preview'}
          aria-pressed={expanded}
          title={expanded ? 'Exit fullscreen preview (Esc)' : 'Expand preview'}
          className="p-2 text-slate-400 hover:text-white"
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
              width: designWidth,
              transform: `scale(${canvasSize.width / designWidth})`,
            }}
          >
            {Object.entries(stacked ? compactLayout : layout).map(
              ([id, [left, top, width, height]]) => (
                <div
                  key={id}
                  data-race-widget={id}
                  className="absolute"
                  style={{ left, top, width, height }}
                >
                  <WidgetFrame>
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
              )
            )}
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
