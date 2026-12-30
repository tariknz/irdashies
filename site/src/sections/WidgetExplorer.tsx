import { Suspense, useLayoutEffect, useRef, useState } from 'react';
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
} from '@irdashies/types';
import { TabButton } from '@irdashies/frontend/components/Settings/components/TabButton';
import { SettingsLoader } from '@irdashies/frontend/components/Settings/SettingsLoader';
import { servePreviewLanguage } from '@irdashies/frontend/i18n/servePreviewLanguage';
import { createPreviewDashboardBridge } from '@irdashies/domain/widgetPreview/dashboardBridge';
import { DashboardReady } from '../components/DashboardReady';
import { WidgetErrorBoundary } from '../components/WidgetErrorBoundary';
import { createSitePreviewBridge } from '../utils/previewChannelRuntime';
import { filterWidgetGroups, widgetGroups } from '../utils/previewWidgets';
import { useWidgetGroups } from '../utils/useWidgetGroups';
import { trackSiteEvent } from '../utils/siteAnalytics';
import { SiteHeading } from '../i18n/SiteTrans';
import { useSiteT } from '../i18n/siteLanguage';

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
  groups: available,
}: {
  groups: ReturnType<typeof widgetGroups>;
}) {
  const t = useSiteT();
  const groups = useWidgetGroups(available);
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
  const selectedName = groups
    .flatMap(({ widgets }) => widgets)
    .find(({ id }) => id === selected)?.name;
  const filtered = filterWidgetGroups(groups, search);
  return (
    <>
      <nav
        aria-label={t('widgets.list.ariaLabel')}
        className="hidden min-h-0 flex-col border-r border-slate-700 bg-slate-950/40 xl:flex"
      >
        <label className="m-3 flex items-center gap-2 rounded-md border border-slate-700 bg-slate-900 px-3 text-slate-400 focus-within:border-slate-400">
          <MagnifyingGlass size={18} />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label={t('widgets.search')}
            placeholder={t('widgets.search')}
            className="w-full min-w-0 bg-transparent py-2 text-sm text-white outline-none placeholder:text-slate-400"
          />
        </label>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          {!filtered.length && (
            <p role="status" className="px-3 py-2 text-sm text-slate-400">
              {t('widgets.noneFound')}
            </p>
          )}
          {filtered.map(({ category, name: categoryName, widgets }) => (
            <div key={category} className="mb-4">
              <h3 className="px-3 py-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {categoryName}
              </h3>
              {widgets.map(({ id, name }) => (
                <Link
                  key={id}
                  to={'/settings/' + id}
                  onClick={() =>
                    trackSiteEvent('widget_preview_interacted', {
                      widget: id,
                      source: 'explorer',
                    })
                  }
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
        {t('widgets.widget')}
        <select
          value={selected}
          onChange={(event) => {
            const widget = event.target.value;
            trackSiteEvent('widget_preview_interacted', {
              widget,
              source: 'explorer',
            });
            navigate('/settings/' + widget, { replace: true });
          }}
          className="min-w-0 flex-1 rounded-md border border-slate-600 bg-slate-800 px-3 py-2 text-base text-white"
        >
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
      <div className="min-h-0 min-w-0 flex-1 overflow-hidden p-4 sm:p-5">
        <WidgetErrorBoundary
          key={widgetId}
          widgetName={selectedName ?? t('widgets.widget')}
        >
          {/* A texts file that loads hides only the settings. */}
          <Suspense>
            <SettingsLoader />
          </Suspense>
        </WidgetErrorBoundary>
      </div>
    </>
  );
}

export default function WidgetExplorer() {
  const t = useSiteT();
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
    const stopLanguage = servePreviewLanguage('en');
    return () => {
      stopLanguage();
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
          <SiteHeading i18nKey="widgets.title" />
        </h2>
        <p className="mt-1 mb-4 text-sm text-slate-400">
          {t('widgets.description')}
        </p>
        <div
          role="group"
          aria-label={t('widgets.simulator.ariaLabel')}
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
