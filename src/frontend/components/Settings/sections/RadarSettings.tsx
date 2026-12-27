import { useContext, useEffect, useMemo, useState } from 'react';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { WidgetScaleSettings } from '../components/WidgetScaleSettings';
import { WidgetCornerSettings } from '../components/WidgetCornerSettings';
import { useDashboard, useSessionStore } from '@irdashies/context';
import type {
  RadarConfig,
  RadarTuning,
  RadarWidgetSettings,
} from '@irdashies/types';
import {
  activeProfile,
  applyProfileChange,
  isOvalTrack,
  profileView,
  type RadarProfileId,
} from '@irdashies/domain/radar/radarProfile';
import { withRadarDefaults } from '../../Radar/hooks/useRadarSettings';
import { SettingToggleRow } from '../components/SettingToggleRow';
import { ToggleSwitch } from '../components/ToggleSwitch';
import { ARC_STYLES } from './RadarSettings/ArcControls';
import { RadarPreview } from './RadarSettings/RadarPreview';
import { SettingsPreviewContext } from '@irdashies/domain/widgetPreview/settingsPreviewContext';
import { RadarPoleSideKey } from './RadarSettings/RadarPoleSideKey';
import {
  RADAR_PRESETS,
  RADAR_SECTIONS,
  isChanged,
  matchesQuery,
  matchingPreset,
  presetChange,
  resetChange,
  type ItemContext,
  type RadarSectionGroup,
  type RadarSettingItem,
  type RadarSettingSection,
  type SettingsLevel,
} from './RadarSettings/radarSettingsItems';
import { useT } from '@irdashies/i18n';

const SETTING_ID = 'radar';
const LEVEL_KEY = 'radarSettingsLevel';
const SECTION_KEY = 'radarSettingsSection';

const GROUPS: { group: RadarSectionGroup; labelKey: string }[] = [
  { group: 'radar', labelKey: 'settings.radar' },
  { group: 'modules', labelKey: 'settings.section.modules' },
  { group: 'other', labelKey: 'settings.section.other' },
  { group: 'dev', labelKey: 'settings.level.dev' },
];

/** A module's switch as an item, so it counts for changes and resets. */
const masterItem = (key: keyof RadarConfig): RadarSettingItem => ({
  id: key,
  level: 0,
  title: () => key,
  keys: [key],
  render: () => null,
});

const readSection = (): string => {
  try {
    return localStorage.getItem(SECTION_KEY) ?? '';
  } catch {
    return '';
  }
};

const LEVELS: { level: SettingsLevel; labelKey: string; active: string }[] = [
  {
    level: 0,
    labelKey: 'settings.level.basic',
    active: 'bg-settings-control text-white',
  },
  {
    level: 1,
    labelKey: 'settings.level.advanced',
    active: 'bg-teal-700 text-white',
  },
  {
    level: 2,
    labelKey: 'settings.level.dev',
    active: 'bg-amber-600 text-white',
  },
];

const readLevel = (): SettingsLevel => {
  try {
    const saved = Number(localStorage.getItem(LEVEL_KEY));
    return saved === 1 || saved === 2 ? saved : 0;
  } catch {
    return 0;
  }
};

const Segmented = <T extends string | number>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string; active?: string }[];
  onChange: (value: T) => void;
}) => (
  <div className="inline-flex rounded-md bg-slate-900 p-0.5 gap-0.5">
    {options.map((option) => (
      <button
        key={option.value}
        type="button"
        aria-pressed={option.value === value}
        onClick={() => onChange(option.value)}
        className={`px-3 py-1 rounded text-sm transition-colors ${
          option.value === value
            ? (option.active ?? 'bg-settings-control text-white')
            : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        {option.label}
      </button>
    ))}
  </div>
);

const LevelBadge = ({ level }: { level: SettingsLevel }) => {
  const t = useT('widgets/radar');
  return level === 0 ? null : (
    <span
      className={`text-[10px] uppercase tracking-wider border rounded px-1 ${
        level === 1
          ? 'text-teal-300 border-teal-300/60'
          : 'text-amber-300 border-amber-300/60'
      }`}
    >
      {level === 1
        ? t('settings.level.advanced.short')
        : t('settings.level.dev')}
    </span>
  );
};

const SectionView = ({
  section,
  items,
  view,
  ctx,
  level,
  changed,
  onReset,
  onOpen,
  showScale,
  widgetId,
}: {
  widgetId: string;
  section: RadarSettingSection;
  items: RadarSettingItem[];
  view: RadarConfig;
  ctx: ItemContext;
  level: SettingsLevel;
  changed: RadarSettingItem[];
  onReset: (items: RadarSettingItem[]) => void;
  onOpen: (sectionId: string) => void;
  showScale: boolean;
}) => {
  const t = useT('widgets/radar');
  const master = section.master;
  const off = master !== undefined && !view[master];
  const arcStyle = ARC_STYLES.find(
    (option) => option.value === view[section.arc?.style ?? 'warningArcStyle']
  );
  return (
    <section aria-label={section.title(t)} className="space-y-4">
      <div className="space-y-1 pb-3 border-b border-slate-700/50">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-lg font-medium text-slate-200 flex items-center gap-2">
            {section.title(t)}
            {section.dev && <LevelBadge level={2} />}
          </h3>
          <div className="flex items-center gap-4">
            {changed.length > 0 && (
              <button
                type="button"
                className="text-xs text-accent-400 hover:text-accent-300"
                onClick={() => onReset(changed)}
              >
                {t('settings.resetSection')}
              </button>
            )}
            {master && (
              <ToggleSwitch
                enabled={view[master]}
                onToggle={(value) => ctx.set({ [master]: value })}
                label={off ? t('settings.state.off') : t('settings.state.on')}
              />
            )}
          </div>
        </div>
        {section.summary && (
          <p className="text-sm text-slate-500">{section.summary(t)}</p>
        )}
      </div>
      {showScale && (
        <>
          <WidgetScaleSettings widgetId={widgetId} />
          <WidgetCornerSettings
            widgetId={widgetId}
            separated={items.length > 0}
          />
        </>
      )}
      {section.dev && level === 2 && section.id === 'processing' && (
        <p className="text-sm rounded-md border border-amber-500/40 bg-amber-500/10 text-amber-200 px-3 py-2">
          {t('settings.devHint')}
        </p>
      )}
      {off && (
        <p className="text-sm text-slate-400">{t('settings.offTurnOnHint')}</p>
      )}
      {!off && section.arc && (
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="text-slate-300">{t('settings.rimArc')}</span>
          <button
            type="button"
            className="text-accent-400 hover:text-accent-300"
            onClick={() => onOpen('arcs')}
          >
            {view[section.arc.on]
              ? arcStyle
                ? t('settings.arcLink.style', { style: t(arcStyle.labelKey) })
                : t('settings.arcLink.arc')
              : t('settings.arcLink.off')}
          </button>
        </div>
      )}
      {!off && !section.arc && items.length === 0 && !showScale && (
        <p className="text-sm text-slate-400">
          {t('settings.nothingAtThisLevel')}
        </p>
      )}
      <div className="space-y-4">
        {items.map((item) => (
          <div
            key={item.id}
            className={`relative ${
              item.level > 0 && !section.dev
                ? 'pl-3 border-l-2 border-teal-400/40'
                : ''
            }`}
          >
            {isChanged(item, view) && (
              <button
                type="button"
                title={t('settings.changed.reset.tooltip')}
                aria-label={t('settings.changed.reset.ariaLabel', {
                  title: item.title(t),
                })}
                className="absolute -left-3 top-2 w-2 h-2 rounded-full bg-accent-400 hover:bg-accent-300"
                onClick={() => onReset([item])}
              />
            )}
            {item.render(ctx)}
          </div>
        ))}
      </div>
    </section>
  );
};

export const RadarSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/radar');
  const tSettings = useT('settings');
  const sharedPreview = useContext(SettingsPreviewContext);
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as RadarWidgetSettings | undefined;
  const layout = currentDashboard?.widgets.find(
    (widget) => widget.id === widgetId
  )?.layout;
  const widgetSize = layout && Math.min(layout.width, layout.height);
  const settings: RadarWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config: withRadarDefaults(savedSettings?.config),
  };
  const trackType = useSessionStore(
    (state) => state.session?.WeekendInfo?.TrackType
  );
  const trackName = useSessionStore(
    (state) => state.session?.WeekendInfo?.TrackDisplayName
  );

  const [level, setLevel] = useState<SettingsLevel>(readLevel);
  useEffect(() => {
    try {
      localStorage.setItem(LEVEL_KEY, String(level));
    } catch {
      // Only a convenience: Basic opens next time instead.
    }
  }, [level]);
  const [query, setQuery] = useState('');
  const [sectionId, setSectionId] = useState(readSection);
  useEffect(() => {
    try {
      localStorage.setItem(SECTION_KEY, sectionId);
    } catch {
      // Only a convenience: the first section opens next time instead.
    }
  }, [sectionId]);
  // Follows the active profile until Road or Oval is picked: the saved
  // settings and the track type can both arrive after mount.
  const [profileOverride, setProfileOverride] = useState<RadarProfileId>();
  const profile = profileOverride ?? activeProfile(settings.config, trackType);

  const config = settings.config;
  const usesOval = config.autoProfile && isOvalTrack(trackType);
  const trackDescriptionKey = trackName
    ? usesOval
      ? 'settings.pickByTrack.description.ovalTrack'
      : 'settings.pickByTrack.description.roadTrack'
    : usesOval
      ? 'settings.pickByTrack.description.thisOvalTrack'
      : 'settings.pickByTrack.description.thisRoadTrack';
  const view = useMemo(() => profileView(config, profile), [config, profile]);

  if (!currentDashboard) {
    return <>{t('common:action.loading')}</>;
  }

  const scaleTitle = tSettings('scale.title');
  const search = query.trim().toLowerCase();
  const scaleMatches =
    search.length > 0 &&
    search.split(/\s+/).every((word) =>
      scaleTitle
        .toLowerCase()
        .split(/\s+/)
        .some((keyword) => keyword.startsWith(word))
    );
  const preset = matchingPreset(view);

  return (
    <BaseSettingsSection
      title={t('settings.page.title')}
      description={t('settings.page.description')}
      settings={settings}
      widgetId={widgetId}
    >
      {(handleConfigChange) => {
        const set = (change: Partial<RadarConfig>) =>
          handleConfigChange(applyProfileChange(config, profile, change));
        const setTuning = (change: Partial<RadarTuning>) =>
          handleConfigChange({ tuning: { ...config.tuning, ...change } });
        const ctx: ItemContext = {
          t,
          view,
          set,
          setTuning,
          config,
          setConfig: handleConfigChange,
        };

        const found = RADAR_SECTIONS.map((section) => ({
          section,
          items: section.items.filter((item) =>
            matchesQuery(item, section, search, t)
          ),
        })).filter(
          ({ section, items }) =>
            items.length > 0 || (section.id === 'look' && scaleMatches)
        );
        // A module that is off shows only its switch.
        const itemsOf = (section: RadarSettingSection) =>
          section.master && !view[section.master]
            ? []
            : section.items.filter(
                (item) => item.level <= level && !item.hidden?.(view)
              );

        const changedIn = (section: RadarSettingSection) => {
          const items = section.items.filter((item) => isChanged(item, view));
          if (section.master) {
            const master = masterItem(section.master);
            if (isChanged(master, view)) items.push(master);
          }
          return items;
        };
        const railSections = RADAR_SECTIONS.filter(
          (section) => !section.dev || level === 2
        );
        const open =
          railSections.find((section) => section.id === sectionId) ??
          railSections[0];
        const shown = search
          ? found
          : [{ section: open, items: itemsOf(open) }];

        return (
          <div className="space-y-4">
            <div className="px-4">
              <RadarPoleSideKey />
            </div>
            <div className="px-4 space-y-3 pb-4 border-b border-slate-700/50">
              <div className="flex flex-wrap gap-x-6 gap-y-3 items-start">
                <div className="space-y-1">
                  <div className="text-xs uppercase tracking-wider text-slate-500">
                    {t('settings.profile.title')}
                  </div>
                  <Segmented
                    value={profile}
                    options={[
                      { value: 'road', label: t('settings.profile.road') },
                      { value: 'oval', label: t('settings.profile.oval') },
                    ]}
                    onChange={setProfileOverride}
                  />
                </div>
                <div className="flex-1 min-w-56">
                  <SettingToggleRow
                    title={t('settings.pickByTrack.title')}
                    description={
                      trackType
                        ? t(trackDescriptionKey, {
                            track: trackName,
                            type: trackType,
                          })
                        : t('settings.pickByTrack.description')
                    }
                    enabled={config.autoProfile}
                    onToggle={(autoProfile) =>
                      handleConfigChange({ autoProfile })
                    }
                  />
                </div>
              </div>
              <div className="space-y-1">
                <div className="text-xs uppercase tracking-wider text-slate-500">
                  {t('settings.preset.title')}
                </div>
                <div className="flex flex-wrap gap-2">
                  {RADAR_PRESETS.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={preset?.id === option.id}
                      onClick={() => set(presetChange(option))}
                      className={`px-3 py-1 rounded-full text-sm border transition-colors ${
                        preset?.id === option.id
                          ? 'border-accent-500 bg-accent-600/20 text-white'
                          : 'border-transparent bg-slate-700 text-slate-200 hover:border-slate-500'
                      }`}
                    >
                      {option.title(t)}
                      <span className="ml-1 text-xs text-slate-400">
                        {option.description(t)}
                      </span>
                    </button>
                  ))}
                  {!preset && (
                    <span className="px-3 py-1 rounded-full text-sm border border-dashed border-settings-boundary text-slate-400">
                      {t('settings.preset.custom')}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-3 items-center">
                <Segmented
                  value={level}
                  options={LEVELS.map(({ level: value, labelKey, active }) => ({
                    value,
                    label: t(labelKey),
                    active,
                  }))}
                  onChange={setLevel}
                />
                <input
                  type="search"
                  aria-label={t('settings.search.ariaLabel')}
                  placeholder={t('settings.search.placeholder')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="settings-field flex-1 min-w-40"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-4 px-4 items-start">
              <nav
                aria-label={t('settings.sections.ariaLabel')}
                className="w-44 shrink-0 space-y-0.5"
              >
                {GROUPS.map(({ group, labelKey }) => {
                  const inGroup = railSections.filter(
                    (section) => section.group === group
                  );
                  if (inGroup.length === 0) return null;
                  return (
                    <div key={group} className="pb-2">
                      <div className="px-2 pt-1 pb-0.5 text-[10.5px] uppercase tracking-wider text-slate-500">
                        {t(labelKey)}
                      </div>
                      {inGroup.map((section) => {
                        const current = !search && section.id === open.id;
                        return (
                          <button
                            key={section.id}
                            type="button"
                            aria-current={current ? 'page' : undefined}
                            onClick={() => {
                              setSectionId(section.id);
                              setQuery('');
                            }}
                            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-sm text-left transition-colors ${
                              current
                                ? 'bg-slate-700 text-white'
                                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-700/40'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                section.master
                                  ? view[section.master]
                                    ? 'bg-green-400'
                                    : 'bg-settings-control'
                                  : 'bg-transparent'
                              }`}
                              title={
                                section.master
                                  ? view[section.master]
                                    ? t('settings.state.on')
                                    : t('settings.state.off')
                                  : undefined
                              }
                            />
                            <span className="flex-1">{section.title(t)}</span>
                            {changedIn(section).length > 0 && (
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-accent-400 shrink-0"
                                title={t('settings.changed.tooltip')}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </nav>

              <div className="flex-1 min-w-64 space-y-6">
                {search && found.length === 0 && (
                  <p className="text-sm text-slate-400">
                    {t('settings.search.noResults')}
                  </p>
                )}
                {shown.map(({ section, items }) => (
                  <SectionView
                    key={section.id}
                    widgetId={widgetId}
                    section={section}
                    items={items}
                    view={view}
                    ctx={ctx}
                    level={level}
                    showScale={
                      section.id === 'look' && (!search || scaleMatches)
                    }
                    changed={changedIn(section)}
                    onReset={(changed) => set(resetChange(changed, view))}
                    onOpen={(id) => {
                      setSectionId(id);
                      setQuery('');
                    }}
                  />
                ))}
              </div>
              {!sharedPreview && (
                <div className="w-50 shrink-0 sticky top-2">
                  <RadarPreview
                    config={view}
                    scene={search ? null : open.id}
                    widgetSize={widgetSize}
                  />
                </div>
              )}
            </div>
          </div>
        );
      }}
    </BaseSettingsSection>
  );
};
