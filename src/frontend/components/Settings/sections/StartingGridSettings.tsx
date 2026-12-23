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
      title="Starting Grid"
      widgetId="startinggrid"
      description={
        <BroadcastModuleDescription obsUrl={obsUrl}>
          Show qualifying results from the Gantry during warmup or gridding. The
          grid closes at green. You can show it again until the leader starts
          lap 2.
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
            <SettingsSection title="Grid" scaleWidgetId="startinggrid">
              <SettingSelectRow<StartingGridConfig['mode']>
                title="Class display"
                value={c.mode}
                options={[
                  { label: 'Overall', value: 'overall' },
                  { label: 'By Class', value: 'classes' },
                  { label: 'My Class Only', value: 'mine' },
                  { label: 'Selected Class', value: 'selected' },
                ]}
                onChange={(v) => set({ mode: v })}
              />
              {c.mode === 'selected' && (
                <SettingSelectRow
                  title="Class"
                  value={c.selectedClass}
                  options={[
                    {
                      label: classes.size
                        ? 'Choose a class'
                        : 'Waiting for session',
                      value: '',
                    },
                    ...[...classes].map(([value, label]) => ({ value, label })),
                  ]}
                  onChange={(v) => set({ selectedClass: v })}
                />
              )}
              <SettingToggleRow
                title="Show automatically during gridding"
                enabled={c.automatic}
                onToggle={(v) => set({ automatic: v })}
              />
              <SettingToggleRow
                title="Hide Broadcast tower while grid is visible"
                enabled={c.hideTower}
                onToggle={(v) => set({ hideTower: v })}
              />
              <SettingToggleRow
                title="Use League Mode nicknames"
                enabled={c.nicknames}
                onToggle={(v) => set({ nicknames: v })}
              />
              <SettingToggleRow
                title="Stagger the right column"
                enabled={c.stagger}
                onToggle={(v) => set({ stagger: v })}
              />
              {slider('rows', 'Visible rows', '')}
            </SettingsSection>
            <SettingsSection title="Playback">
              <SettingSelectRow<StartingGridConfig['effect']>
                title="Motion"
                value={c.effect}
                options={[
                  { label: 'Continuous scroll', value: 'scroll' },
                  { label: 'Paged slide', value: 'slide' },
                  { label: 'Paged crossfade', value: 'fade' },
                ]}
                onChange={(v) => set({ effect: v })}
              />
              <SettingSelectRow<StartingGridConfig['finish']>
                title="After the final row"
                value={c.finish}
                options={[
                  { label: 'Hide', value: 'hide' },
                  { label: 'Loop', value: 'loop' },
                  { label: 'Hold final group', value: 'hold' },
                ]}
                onChange={(v) => set({ finish: v })}
              />
              {c.effect === 'scroll' && slider('rowSeconds', 'Time per row')}
              {slider('pageSeconds', 'Page hold')}
              {slider('transition', 'Transition duration')}
              {slider('initialHold', 'Initial hold')}
              {c.finish !== 'hold' && slider('finalHold', 'Final hold')}
            </SettingsSection>
            <SettingsSection title="Appearance">
              <SettingSelectRow<StartingGridConfig['surface']>
                title="Background"
                value={c.surface}
                options={[
                  { label: 'Dark', value: 'dark' },
                  { label: 'Translucent black with blur', value: 'blur' },
                  { label: 'Clear', value: 'clear' },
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
                  Advanced Appearance
                </summary>
                {c.surface !== 'clear' && (
                  <>
                    {color('panelColor', 'Background colour')}
                    {slider('panelOpacity', 'Background opacity', '%')}
                  </>
                )}
                {c.surface === 'blur' &&
                  slider('blur', 'Blur where supported', ' px')}
                {color('cardColor', 'Driver card colour')}
                {slider('cardOpacity', 'Driver card opacity', '%')}
                {color('poleColor', 'Pole highlight')}
              </details>
            </SettingsSection>
          </>
        );
      }}
    </BaseSettingsSection>
  );
}
