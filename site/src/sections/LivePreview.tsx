import {
  useCallback,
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
} from '@phosphor-icons/react';
import { WIDGET_MAP } from '@irdashies/frontend/WidgetIndex';
import { getWidgetName } from '@irdashies/frontend/constants/widgetNames';
import { DashboardProvider, useDashboard } from '@irdashies/context';
import { LanguageProvider, useT } from '@irdashies/i18n';
import {
  defaultDashboard,
  getWidgetDefaultConfig,
  type WidgetId,
} from '@irdashies/types';
import {
  activateCompactWidget,
  EXCLUDED_RACE_WIDGETS,
} from '../utils/previewWidgets';
import { DashboardReady } from '../components/DashboardReady';
import {
  PreviewSettingsButton,
  type PreviewSettingsRequest,
} from '../components/PreviewSettingsPanel';
import { WidgetErrorBoundary } from '../components/WidgetErrorBoundary';
import { createPreviewDashboardBridge } from '@irdashies/domain/widgetPreview/dashboardBridge';
import { RACE_SCENES, type RaceScene } from '../utils/raceRecording';
import { RacePreview } from './RacePreview';
import { RaceWidgetMenu, raceWidgetGroups } from './RaceWidgetMenu';
import { useWidgetGroups } from '../utils/useWidgetGroups';
import { useSiteT } from '../i18n/siteLanguage';
import { useExpandedPreview } from '../utils/useExpandedPreview';
import { trackSiteEvent } from '../utils/siteAnalytics';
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
  blindspotmonitor: [640, 324],
} satisfies Partial<Record<WidgetId, [number, number]>>;

type RaceWidget = keyof typeof raceSizes;

// Portrait keeps the replay clear and offers Standings in the widget picker.
const compactLayout = {
  pitlanehelper: [8, 368, 214, 250],
  fuel: [276, 368, 340, 258],
  flag: [8, 8, 110, 130],
  tachometer: [122, 200, 396, 50],
  standings: undefined,
  map: [446, 8, 186, 110],
  relative: [230, 368, 402, 300],
  input: [122, 258, 396, 94],
  radar: [8, 398, 214, 214],
  fastercarsfrombehind: [8, 8, 272, 106],
  slowcarahead: [190, 114, 260, 42],
  blindspotmonitor: [160, 90, 320, 180],
} satisfies Partial<Record<WidgetId, number[] | undefined>>;

const widgets = defaultDashboard.widgets.map((widget) => {
  // A pit window can extend beyond these short clips. Keep the preview
  // focused on live tank level, range and recorded consumption.
  if (widget.id === 'fuel')
    return {
      ...widget,
      config: {
        ...getWidgetDefaultConfig('fuel'),
        layoutTree: {
          id: 'race-fuel',
          type: 'box' as const,
          direction: 'col' as const,
          widgets: ['fuelGauge', 'fuelGrid'],
        },
      },
    };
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
] as const;
const PAD = 20;

const AVAILABLE_WIDGETS = (Object.keys(WIDGET_MAP) as WidgetId[])
  .filter((id) => !EXCLUDED_RACE_WIDGETS.has(id))
  .map((id) => ({
    id,
    component: WIDGET_MAP[id] as React.ComponentType<unknown>,
  }));

function getDefaultSize(widgetId: string) {
  if (widgetId === 'gantry') return { width: 1000, height: 560 };
  const widget = defaultDashboard.widgets.find((w) => w.id === widgetId);
  return {
    width: widget?.layout?.width ?? 300,
    // Fit the drag frame to the seven drivers and session bars in both clips.
    height: widgetId === 'standings' ? 344 : (widget?.layout?.height ?? 200),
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
    fuel,
    pitlanehelper,
    flag,
    tachometer,
    blindspotmonitor,
    fastercarsfrombehind,
    slowcarahead,
  } = positions;
  relative.x = canvasW - relative.width - pad;
  relative.y = canvasH - relative.height;
  map.x = canvasW - map.width - pad;
  fuel.x = canvasW - fuel.width - pad;
  fuel.y = map.y + map.height + pad;
  pitlanehelper.y = standings.y + standings.height + pad;
  pitlanehelper.width = 200 * fit;
  pitlanehelper.height = 245 * fit;
  flag.x = standings.x + standings.width + pad;
  tachometer.x = (canvasW - tachometer.width) / 2;
  tachometer.y = canvasH - input.height - tachometer.height - 2 * pad;
  input.x = (canvasW - input.width) / 2;
  input.y = canvasH - input.height - pad;
  const trace = positions.laptrace;
  if (trace) {
    trace.x = (canvasW - trace.width) / 2;
    trace.y = Math.max(pad, input.y - trace.height - pad);
  }
  radar.y = canvasH - radar.height - pad;
  standings.height = Math.min(standings.height, radar.y - 2 * pad);
  fastercarsfrombehind.x = (canvasW - fastercarsfrombehind.width) / 2;
  slowcarahead.x = (canvasW - slowcarahead.width) / 2;
  slowcarahead.y = fastercarsfrombehind.height + 2 * pad;
  blindspotmonitor.width = canvasW / 2;
  blindspotmonitor.x = canvasW / 4;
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
    <LanguageProvider>
      <DashboardProvider bridge={bridge}>
        <DashboardReady>
          <PreviewEditor />
        </DashboardReady>
      </DashboardProvider>
    </LanguageProvider>
  );
}

function PreviewEditor() {
  const t = useSiteT();
  const appText = useT('settings');
  const groups = useWidgetGroups(raceWidgetGroups);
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
  const [scene, setScene] = useState<RaceScene>(RACE_SCENES[0]);
  const [compactWidget, setCompactWidget] = useState('');
  const customized = useRef(new Set<string>());
  useLayoutEffect(() => {
    if (compact && compactWidget) return;
    const suggested = new Set<string>(scene.widgets);
    const automatic = new Set<string>(
      RACE_SCENES.flatMap((item) => item.widgets)
    );
    onDashboardUpdated?.((dashboard) => ({
      ...dashboard,
      widgets: dashboard.widgets.map((widget) =>
        automatic.has(widget.id) && !customized.current.has(widget.id)
          ? { ...widget, enabled: suggested.has(widget.id) }
          : widget
      ),
    }));
  }, [scene, compact, compactWidget, onDashboardUpdated]);
  useLayoutEffect(() => {
    if (!compact || !compactWidget) return;
    return activateCompactWidget(bridge, compactWidget);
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
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    // Match the phone poster's stacked layout before the first paint.
    setCanvasSize({ width: canvas.clientWidth, height: canvas.clientHeight });
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setCanvasSize({ width, height });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  const toggleWidget = useCallback(
    (id: string) => {
      customized.current.add(id);
      trackSiteEvent('widget_preview_interacted', {
        widget: id,
        source: 'race',
      });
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
    customized.current.clear();
    const suggested = new Set<string>(scene.widgets);
    onDashboardUpdated?.({
      ...raceDashboard,
      widgets: widgets.map((widget) =>
        suggested.has(widget.id) ? { ...widget, enabled: true } : widget
      ),
    });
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
  const singleSize =
    compactWidget === 'blindspotmonitor'
      ? positions.blindspotmonitor
      : getDefaultSize(compactWidget);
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
      <RacePreview
        onSceneChange={setScene}
        toolbar={
          <>
            {compact ? (
              <label className="order-last basis-full sm:order-none sm:basis-auto min-w-0 flex-1 flex items-center gap-2 text-sm text-slate-300">
                {t('race.widget')}
                <select
                  value={compactWidget}
                  onChange={(event) => {
                    const widget = event.target.value;
                    if (widget) {
                      trackSiteEvent('widget_preview_interacted', {
                        widget,
                        source: 'race',
                      });
                    }
                    setCompactWidget(widget);
                  }}
                  className="min-w-0 flex-1 rounded-sm bg-slate-800 border border-slate-600 px-2 py-1 text-base text-white"
                >
                  <option value="">{t('race.layout')}</option>
                  {groups.map(({ category, name: categoryName, widgets }) => (
                    <optgroup key={category} label={categoryName}>
                      {widgets.map(({ id, name }) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
            ) : (
              <>
                <div
                  role="group"
                  aria-label={t('race.featuredWidgets.ariaLabel')}
                  className="flex flex-wrap flex-1 gap-1.5"
                >
                  {FEATURED_WIDGETS.map((id) => (
                    <button
                      key={id}
                      aria-pressed={activeWidgets.has(id)}
                      onClick={() => toggleWidget(id)}
                      className={[
                        'rounded-sm border px-2 py-1 text-xs font-bold transition-colors',
                        activeWidgets.has(id)
                          ? 'border-red-600/60 bg-red-600/15 text-white'
                          : 'border-slate-700 text-slate-300 hover:bg-slate-800',
                      ].join(' ')}
                    >
                      {getWidgetName(id, appText)}
                    </button>
                  ))}
                </div>
                <RaceWidgetMenu
                  activeWidgets={activeWidgets}
                  onToggle={toggleWidget}
                />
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
              aria-label={t('race.resetLayout')}
              title={t('race.resetLayout')}
              className="p-1.5 text-slate-400 hover:text-white"
            >
              <ArrowCounterClockwise size={18} />
            </button>
            <button
              onClick={toggleExpanded}
              aria-label={t(
                expanded ? 'race.exitFullscreen.ariaLabel' : 'race.expand'
              )}
              aria-pressed={expanded}
              title={t(
                expanded ? 'race.exitFullscreen.tooltip' : 'race.expand'
              )}
              className="p-1.5 text-slate-400 hover:text-white"
            >
              {expanded ? <ArrowsIn size={18} /> : <ArrowsOut size={18} />}
            </button>
          </>
        }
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
              if (
                stacked &&
                ((id === 'relative' && activeWidgets.has('fuel')) ||
                  (id === 'radar' && activeWidgets.has('pitlanehelper')))
              )
                return null;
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
                    <WidgetErrorBoundary
                      widgetName={getWidgetName(id, appText)}
                    >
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
                top:
                  compactWidget === 'blindspotmonitor'
                    ? (canvasSize.height - singleSize.height * singleScale) / 2
                    : 12,
                transform: `scale(${singleScale})`,
              }}
            >
              <WidgetFrame>
                <WidgetErrorBoundary
                  widgetName={getWidgetName(singleWidget.id, appText)}
                >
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
              label={getWidgetName(widget.id, appText)}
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
