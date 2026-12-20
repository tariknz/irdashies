import { useLayoutEffect, useRef, useState } from 'react';
import { MagnifyingGlass } from '@phosphor-icons/react';
import {
  Link,
  MemoryRouter,
  Navigate,
  Route,
  Routes,
  useNavigate,
  useParams,
} from 'react-router-dom';
import { DashboardProvider, useDashboard } from '@irdashies/context';
import {
  type ActiveSimulator,
  defaultDashboard,
  SIMULATOR_IDS,
  WIDGET_CATEGORIES,
  WIDGET_MANIFESTS,
} from '@irdashies/types';
import { TabButton } from '@irdashies/frontend/components/Settings/components/TabButton';
import { SettingsLoader } from '@irdashies/frontend/components/Settings/SettingsLoader';
import { createPreviewDashboardBridge } from '@irdashies/domain/widgetPreview/dashboardBridge';
import { DashboardReady } from '../components/DashboardReady';
import { WidgetErrorBoundary } from '../components/WidgetErrorBoundary';
import { createSitePreviewBridge } from '../utils/previewChannelRuntime';
import { EXCLUDED_WIDGETS } from '../utils/previewWidgets';

function widgetGroups(simulator: ActiveSimulator) {
  return WIDGET_CATEGORIES.map((category) => ({
    category,
    widgets: WIDGET_MANIFESTS.filter(
      (widget) =>
        widget.category === category &&
        widget.simulators.includes(simulator) &&
        !EXCLUDED_WIDGETS.has(widget.id)
    ).sort((a, b) => a.name.localeCompare(b.name)),
  })).filter((group) => group.widgets.length);
}

function createExplorer(simulator: ActiveSimulator) {
  const { bridge } = createPreviewDashboardBridge(defaultDashboard, {
    simulator,
    onSave: () => undefined,
  });
  return {
    groups: widgetGroups(simulator),
    dashboard: bridge,
  };
}

function WidgetBrowser({
  groups,
}: {
  groups: ReturnType<typeof widgetGroups>;
}) {
  const { widgetId } = useParams();
  const { currentDashboard } = useDashboard();
  const selected =
    currentDashboard?.widgets.find((widget) => widget.id === widgetId)?.type ??
    widgetId;
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  if (
    !groups.some(({ widgets }) => widgets.some(({ id }) => id === selected))
  ) {
    return <Navigate to="/settings/relative" replace />;
  }
  const query = search.trim().toLowerCase();
  const filtered = groups
    .map(({ category, widgets }) => ({
      category,
      widgets: widgets.filter(({ name, menuLabel }) =>
        [name, menuLabel, category].some((label) =>
          label?.toLowerCase().includes(query)
        )
      ),
    }))
    .filter((group) => group.widgets.length);
  return (
    <>
      <nav
        aria-label="Widgets"
        className="hidden min-h-0 flex-col border-r border-slate-700 bg-slate-950/40 xl:flex"
      >
        <label className="m-3 flex items-center gap-2 rounded-md border border-slate-700 bg-slate-900 px-3 text-slate-400 focus-within:border-slate-400">
          <MagnifyingGlass size={18} />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label="Search widgets"
            placeholder="Search widgets"
            className="w-full min-w-0 bg-transparent py-2 text-sm text-white outline-none placeholder:text-slate-400"
          />
        </label>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          {!filtered.length && (
            <p role="status" className="px-3 py-2 text-sm text-slate-400">
              No widgets found.
            </p>
          )}
          {filtered.map(({ category, widgets }) => (
            <div key={category} className="mb-4">
              <h3 className="px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {category}
              </h3>
              {widgets.map(({ id, name }) => (
                <Link
                  key={id}
                  to={'/settings/' + id}
                  replace
                  aria-current={selected === id ? 'page' : undefined}
                  className="block rounded border-l-2 border-transparent px-3 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white aria-[current=page]:border-red-500 aria-[current=page]:bg-red-600/15 aria-[current=page]:text-white"
                >
                  {name}
                </Link>
              ))}
            </div>
          ))}
        </div>
      </nav>
      <label className="flex items-center gap-3 border-b border-slate-700 px-4 py-3 text-sm font-bold xl:hidden">
        Widget
        <select
          value={selected}
          onChange={(event) =>
            navigate('/settings/' + event.target.value, { replace: true })
          }
          className="min-w-0 flex-1 rounded-md border border-slate-600 bg-slate-800 px-3 py-2 text-base text-white"
        >
          {groups.map(({ category, widgets }) => (
            <optgroup key={category} label={category}>
              {widgets.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <div className="min-h-0 min-w-0 flex-1 overflow-hidden p-4 sm:p-5">
        <WidgetErrorBoundary key={widgetId} widgetName={selected ?? 'Widget'}>
          <SettingsLoader />
        </WidgetErrorBoundary>
      </div>
    </>
  );
}

export default function WidgetExplorer() {
  const container = useRef<HTMLDivElement>(null);
  const [simulator, setSimulator] = useState<ActiveSimulator>('iracing');
  const [explorers] = useState(() => ({
    iracing: createExplorer('iracing'),
    lmu: createExplorer('lmu'),
  }));
  const { groups, dashboard } = explorers[simulator];
  useLayoutEffect(() => {
    if (!container.current) return;
    const bridge = createSitePreviewBridge(container.current);
    window.widgetPreviewBridge = bridge;
    return () => {
      void bridge.disconnect();
      delete window.widgetPreviewBridge;
    };
  }, []);
  return (
    <section aria-labelledby="widgets-heading" className="px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-7xl">
        <h2
          id="widgets-heading"
          className="text-2xl font-black uppercase tracking-tight md:text-3xl"
        >
          Explore <span className="text-red-600">Widgets</span>
        </h2>
        <p className="mt-1 mb-4 text-sm text-slate-400">
          Pick a widget and try its settings with sample race data. Changes stay
          in this preview.
        </p>
        <div
          role="group"
          aria-label="Widget simulator"
          className="settings-shell flex gap-1"
        >
          {SIMULATOR_IDS.map((id) => (
            <TabButton
              key={id}
              id={id}
              activeTab={simulator}
              setActiveTab={setSimulator}
            >
              {id === 'iracing' ? 'iRacing' : 'LMU'}
            </TabButton>
          ))}
        </div>
        <div
          ref={container}
          className="flex h-248 flex-col overflow-hidden rounded-lg border border-slate-700 bg-slate-900 lg:h-180 xl:grid xl:grid-cols-[14rem_minmax(0,1fr)] xl:grid-rows-1"
        >
          <MemoryRouter initialEntries={['/settings/relative']}>
            <DashboardProvider key={simulator} bridge={dashboard}>
              <DashboardReady>
                <Routes>
                  <Route
                    path="/settings/:widgetId"
                    element={<WidgetBrowser groups={groups} />}
                  />
                </Routes>
              </DashboardReady>
            </DashboardProvider>
          </MemoryRouter>
        </div>
      </div>
    </section>
  );
}
