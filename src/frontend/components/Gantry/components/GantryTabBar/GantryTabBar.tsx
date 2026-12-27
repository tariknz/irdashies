import { memo } from 'react';
import { PushPin } from '@phosphor-icons/react';
import logo from '../../../../assets/icons/logo.svg';
import { useWidgetScale } from '@irdashies/domain/widgetPresentation/WidgetScale';
import { useT } from '@irdashies/i18n';
import { Tooltip } from '../Tooltip/Tooltip';
import { titleBarClearance } from './titleBarClearance';
type GantryView = 'standings-incidents' | 'lap-graph' | 'pit-stops';

interface GantryTabBarProps {
  activeView: GantryView;
  onViewChange: (view: GantryView) => void;
  /** Display name of the sim feeding the Gantry, or null when none is. */
  connectedSimulator?: string | null;
  drivers: { carIdx: number; name: string; carNumber: string }[];
  followedCarIdx: number | null;
  onFollowChange: (carIdx: number | null) => void;
  alwaysOnTop: boolean;
  onAlwaysOnTopChange: (alwaysOnTop: boolean) => void;
}

/** Translation keys. */
const VIEW_LABELS: Record<GantryView, string> = {
  'standings-incidents': 'tabBar.standingsIncidents.label',
  'lap-graph': 'tabBar.lapGraph.label',
  'pit-stops': 'tabBar.pitStops.label',
};

const VIEW_TOOLTIPS: Record<GantryView, string> = {
  'standings-incidents': 'tabBar.standingsIncidents.tooltip',
  'lap-graph': 'tabBar.lapGraph.tooltip',
  'pit-stops': 'tabBar.pitStops.tooltip',
};

export const GantryTabBar = memo(
  ({
    activeView,
    onViewChange,
    connectedSimulator = null,
    drivers,
    followedCarIdx,
    onFollowChange,
    alwaysOnTop,
    onAlwaysOnTopChange,
  }: GantryTabBarProps) => {
    const t = useT('widgets/gantry');
    const widgetScale = useWidgetScale();
    return (
      <div className="settings-shell @container shrink-0 bg-slate-950 text-slate-200">
        <header
          className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-700 py-1 [-webkit-app-region:drag] @min-[64rem]:grid @min-[64rem]:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"
          style={titleBarClearance(widgetScale)}
        >
          <div className="flex min-w-0 items-center gap-3">
            <img src={logo} alt="" className="h-7 w-7 shrink-0" />
            <span className="shrink-0 text-lg font-semibold tracking-[-0.04em] text-white">
              ir<span className="text-red-600">Dashies</span>
            </span>
            <span aria-hidden="true" className="h-5 w-px bg-slate-700" />
            <h1 className="text-sm font-normal text-slate-300">
              {t('window.title')}
            </h1>
          </div>
          <div className="flex min-w-0 flex-auto items-center justify-center justify-self-center gap-2 text-xs text-slate-400">
            {connectedSimulator && (
              <>
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400"
                  aria-hidden="true"
                />
                <span className="truncate">
                  {t('tabBar.simulatorConnected', {
                    simulator: connectedSimulator,
                  })}
                </span>
              </>
            )}
          </div>
          <div className="ml-auto flex flex-wrap items-center justify-end justify-self-end gap-2 [-webkit-app-region:no-drag]">
            <span className="text-sm text-slate-400">
              {t('tabBar.follow.label')}
            </span>
            <Tooltip content={t('tabBar.follow.tooltip')} placement="bottom">
              <select
                aria-label={t('tabBar.follow.ariaLabel')}
                value={followedCarIdx ?? ''}
                onChange={(e) =>
                  onFollowChange(e.target.value ? Number(e.target.value) : null)
                }
                className="settings-field w-48"
              >
                <option value="">{t('tabBar.follow.allDrivers')}</option>
                {drivers.map((d) => (
                  <option key={d.carIdx} value={d.carIdx}>
                    #{d.carNumber} {d.name}
                  </option>
                ))}
              </select>
            </Tooltip>
            <Tooltip
              content={
                alwaysOnTop
                  ? t('tabBar.keepOnTop.on.tooltip')
                  : t('tabBar.keepOnTop.off.tooltip')
              }
              placement="bottom"
            >
              <button
                type="button"
                aria-label={t('tabBar.keepOnTop.ariaLabel')}
                aria-pressed={alwaysOnTop}
                onClick={() => onAlwaysOnTopChange(!alwaysOnTop)}
                className="settings-button aria-pressed:border-accent-400 aria-pressed:text-accent-300"
              >
                <PushPin size={16} weight={alwaysOnTop ? 'fill' : 'regular'} />
                {t('tabBar.keepOnTop.ariaLabel')}
              </button>
            </Tooltip>
          </div>
        </header>
        <nav
          aria-label={t('tabBar.views.ariaLabel')}
          className="flex items-end gap-1 border-b border-slate-700 bg-slate-900 px-4"
        >
          {(
            ['standings-incidents', 'lap-graph', 'pit-stops'] as GantryView[]
          ).map((view) => (
            <Tooltip
              key={view}
              content={t(VIEW_TOOLTIPS[view])}
              placement="bottom"
            >
              <button
                type="button"
                aria-pressed={activeView === view}
                onClick={() => onViewChange(view)}
                className={[
                  'inline-flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-t-md border-b-2 px-3 py-2 text-sm font-semibold transition-colors',
                  activeView === view
                    ? 'border-accent-400 bg-accent-400/10 text-accent-200'
                    : 'border-transparent text-slate-400 hover:bg-slate-800 hover:text-slate-200',
                ].join(' ')}
              >
                {t(VIEW_LABELS[view])}
              </button>
            </Tooltip>
          ))}
        </nav>
      </div>
    );
  }
);
GantryTabBar.displayName = 'GantryTabBar';
