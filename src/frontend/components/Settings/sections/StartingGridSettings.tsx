import { useT } from '@irdashies/i18n';
import { useDashboard, useSessionDrivers } from '@irdashies/context';
import { leagueClassKeyOf, type StartingGridConfig } from '@irdashies/types';
import {
  defaults,
  limits,
  gridConfig,
} from '@irdashies/domain/broadcast/gridModel';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { BroadcastModuleDescription } from './BroadcastModuleDescription';
import { SettingsSection } from '../components/SettingSection';
import { SettingToggleRow } from '../components/SettingToggleRow';
import { SettingSelectRow } from '../components/SettingSelectRow';
import { SettingSliderRow } from '../components/SettingSliderRow';
import { useBroadcastExcludedCarIdxs } from '@irdashies/domain/broadcast/useBroadcastExcludedCarIdxs';

export function StartingGridSettings({ obsUrl }: { obsUrl?: string }) {
  const t = useT('widgets/startinggrid');
  const { currentDashboard } = useDashboard();
  const drivers = useSessionDrivers();
  const excluded = useBroadcastExcludedCarIdxs();
  const classes = new Map(
    drivers
      ?.filter(
        (d) => !d.CarIsPaceCar && !d.IsSpectator && !excluded.has(d.CarIdx)
      )
      .map((d) => [leagueClassKeyOf(d), d.CarClassShortName])
  );
  const widget = currentDashboard?.widgets.find((w) => w.id === 'startinggrid');
  const c = gridConfig(widget?.config as StartingGridConfig | undefined);
  return (
    <BaseSettingsSection<StartingGridConfig>
      disableInternalScroll
      title={t('settings.page.title')}
      widgetId="startinggrid"
      description={
        <BroadcastModuleDescription obsUrl={obsUrl}>
          {t('settings.page.description')}
        </BroadcastModuleDescription>
      }
      settings={{ enabled: widget?.enabled ?? false, config: c }}
    >
      {(set) => {
        const slider = (
          key: keyof typeof limits,
          title: string,
          units = ' s'
        ) => {
          const [min, max, step] = limits[key];
          return (
            <SettingSliderRow
              title={title}
              value={c[key]}
              min={min}
              max={max}
              step={step}
              units={units}
              onChange={(v) => set({ [key]: v })}
            />
          );
        };
        const color = (
          key: 'panelColor' | 'cardColor' | 'poleColor',
          title: string
        ) => (
          <label className="flex items-center justify-between text-sm text-slate-300">
            {title}
            <input
              className="h-8 w-14 cursor-pointer rounded bg-settings-control"
              type="color"
              value={c[key]}
              onChange={(e) => set({ [key]: e.target.value })}
            />
          </label>
        );
        return (
          <>
            <SettingsSection
              title={t('settings.grid')}
              scaleWidgetId="startinggrid"
            >
              <SettingSelectRow<StartingGridConfig['mode']>
                title={t('settings.mode')}
                value={c.mode}
                options={[
                  { label: t('settings.overall'), value: 'overall' },
                  { label: t('settings.classes'), value: 'classes' },
                  { label: t('settings.mine'), value: 'mine' },
                  { label: t('settings.selected'), value: 'selected' },
                ]}
                onChange={(v) => set({ mode: v })}
              />
              {c.mode === 'selected' && (
                <SettingSelectRow
                  title={t('settings.class')}
                  value={c.selectedClass}
                  options={[
                    {
                      label: classes.size
                        ? t('settings.choose')
                        : t('settings.waiting'),
                      value: '',
                    },
                    ...[...classes].map(([value, label]) => ({ value, label })),
                  ]}
                  onChange={(v) => set({ selectedClass: v })}
                />
              )}
              <SettingToggleRow
                title={t('settings.automatic')}
                enabled={c.automatic}
                onToggle={(v) => set({ automatic: v })}
              />
              <SettingToggleRow
                title={t('settings.hideTower')}
                enabled={c.hideTower}
                onToggle={(v) => set({ hideTower: v })}
              />
              <SettingToggleRow
                title={t('settings.nicknames')}
                enabled={c.nicknames}
                onToggle={(v) => set({ nicknames: v })}
              />
              <SettingToggleRow
                title={t('settings.stagger')}
                enabled={c.stagger}
                onToggle={(v) => set({ stagger: v })}
              />
              {slider('rows', t('settings.rows'), '')}
            </SettingsSection>
            <SettingsSection title={t('settings.playback')}>
              <SettingSelectRow<StartingGridConfig['effect']>
                title={t('settings.effect')}
                value={c.effect}
                options={[
                  { label: t('settings.scroll'), value: 'scroll' },
                  { label: t('settings.slide'), value: 'slide' },
                  { label: t('settings.fade'), value: 'fade' },
                ]}
                onChange={(v) => set({ effect: v })}
              />
              <SettingSelectRow<StartingGridConfig['finish']>
                title={t('settings.finish')}
                value={c.finish}
                options={[
                  { label: t('settings.hide'), value: 'hide' },
                  { label: t('settings.loop'), value: 'loop' },
                  { label: t('settings.hold'), value: 'hold' },
                ]}
                onChange={(v) => set({ finish: v })}
              />
              {c.effect === 'scroll' &&
                slider('rowSeconds', t('settings.rowSeconds'))}
              {slider('pageSeconds', t('settings.pageSeconds'))}
              {slider('transition', t('settings.transition'))}
              {slider('initialHold', t('settings.initialHold'))}
              {c.finish !== 'hold' &&
                slider('finalHold', t('settings.finalHold'))}
            </SettingsSection>
            <SettingsSection title={t('settings.appearance')}>
              <SettingSelectRow<StartingGridConfig['surface']>
                title={t('settings.surface')}
                value={c.surface}
                options={[
                  { label: t('settings.dark'), value: 'dark' },
                  { label: t('settings.blur'), value: 'blur' },
                  { label: t('settings.clear'), value: 'clear' },
                ]}
                onChange={(v) =>
                  set({
                    surface: v,
                    panelOpacity: v === 'blur' ? 60 : 100,
                    panelColor: v === 'blur' ? '#000000' : defaults.panelColor,
                  })
                }
              />
              <details className="space-y-4">
                <summary className="cursor-pointer font-semibold text-slate-200">
                  {t('settings.advanced')}
                </summary>
                {c.surface !== 'clear' && (
                  <>
                    {color('panelColor', t('settings.panelColor'))}
                    {slider('panelOpacity', t('settings.panelOpacity'), '%')}
                  </>
                )}
                {c.surface === 'blur' &&
                  slider('blur', t('settings.blurRadius'), ' px')}
                {color('cardColor', t('settings.cardColor'))}
                {slider('cardOpacity', t('settings.cardOpacity'), '%')}
                {color('poleColor', t('settings.poleColor'))}
              </details>
            </SettingsSection>
          </>
        );
      }}
    </BaseSettingsSection>
  );
}
