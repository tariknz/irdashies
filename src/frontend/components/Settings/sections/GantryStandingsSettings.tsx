import { useNavigate } from 'react-router-dom';
import { PlusIcon, TrashIcon, WarningIcon } from '@phosphor-icons/react';
import { useDashboard } from '@irdashies/context';
import {
  resolveGantryStandings,
  type GantryStandingsSource,
} from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import { SettingSelectRow } from '../components/SettingSelectRow';
import { SettingsSection } from '../components/SettingSection';
import {
  copyOverlayToGantryStandings,
  createGantryStandingsLayout,
  deleteGantryStandingsLayout,
  newGantryStandingsId,
  readGantryStandings,
  withGantryStandings,
} from './gantryStandingsEdits';

/** `label` is a translation key. */
const SOURCE_OPTIONS: { label: string; value: GantryStandingsSource }[] = [
  { label: 'settings.standingsView.builtIn', value: 'builtin' },
  { label: 'settings.standingsView.useOverlay', value: 'overlay' },
  { label: 'settings.standingsView.gantryOnly', value: 'gantry' },
];

const smallButtonClass =
  'flex items-center gap-1 px-2 py-1 text-xs rounded border transition-colors';

/** Settings > Gantry > Standings. */
export const GantryStandingsSettings = () => {
  const t = useT('widgets/gantry');
  const { currentDashboard, onDashboardUpdated } = useDashboard();
  const navigate = useNavigate();
  if (!currentDashboard) return null;

  const saved = readGantryStandings(currentDashboard);
  const resolved = resolveGantryStandings(currentDashboard);
  const layoutId =
    resolved.status === 'ready' && resolved.source === 'gantry'
      ? resolved.widget.id
      : undefined;
  const hasOverlay = currentDashboard.widgets.some((w) => w.id === 'standings');

  const commit = (next: typeof currentDashboard) => onDashboardUpdated?.(next);

  const createLayout = () => {
    const widgetId = newGantryStandingsId();
    commit(createGantryStandingsLayout(currentDashboard, widgetId));
    navigate(`/settings/${widgetId}`);
  };

  return (
    <SettingsSection title={t('settings.tab.standings')}>
      <SettingSelectRow<GantryStandingsSource>
        title={t('settings.standingsView.title')}
        description={t('settings.standingsView.hint')}
        value={saved.source}
        options={SOURCE_OPTIONS.map((option) => ({
          ...option,
          label: t(option.label),
          disabled: option.value === 'overlay' && !hasOverlay,
        }))}
        onChange={(source) =>
          commit(withGantryStandings(currentDashboard, { ...saved, source }))
        }
      />

      {saved.source === 'overlay' && (
        <p className="text-xs text-slate-400">
          {t('settings.standingsView.description')}
        </p>
      )}

      {saved.source === 'gantry' && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {!layoutId && (
              <button
                type="button"
                onClick={createLayout}
                className={`settings-button-primary`}
              >
                <PlusIcon size={12} />{' '}
                {t('settings.standingsView.createLayout')}
              </button>
            )}
            {layoutId && (
              <>
                <button
                  type="button"
                  onClick={() => navigate(`/settings/${layoutId}`)}
                  className={`${smallButtonClass} bg-slate-700 hover:bg-settings-hover text-slate-200 border-settings-boundary`}
                >
                  {t('settings.standingsView.editLayout')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    commit(
                      copyOverlayToGantryStandings(currentDashboard, layoutId)
                    )
                  }
                  className={`${smallButtonClass} bg-slate-700 hover:bg-settings-hover text-slate-200 border-settings-boundary`}
                >
                  {t('common:settingsPage.copySettingsFromOverlay')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    commit(
                      deleteGantryStandingsLayout(currentDashboard, layoutId)
                    )
                  }
                  className={`${smallButtonClass} bg-red-900/50 hover:bg-red-900 text-red-200 border-red-800`}
                >
                  <TrashIcon size={12} /> {t('settings.panel.deleteLayout')}
                </button>
              </>
            )}
          </div>

          {!layoutId && (
            <p className="flex items-center gap-1 text-xs text-amber-300">
              <WarningIcon size={14} />
              {resolved.status === 'removed'
                ? t('settings.standingsView.layoutRemoved')
                : t('settings.standingsView.noLayoutYet')}
            </p>
          )}
        </div>
      )}
    </SettingsSection>
  );
};
