import { useState } from 'react';
import { useStoredTab } from '../hooks/useStoredTab';
import { memo } from 'react';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import {
  GantryWidgetSettings,
  GantryConfig,
  LapGraphAxisFit,
  LapGraphYAxisMode,
  SessionRetention,
  INCIDENT_THRESHOLD_BOUNDS,
  LAP_GRAPH_GAP_MAX_BOUNDS,
  LAP_GRAPH_LAP_WINDOW_BOUNDS,
  DEFAULT_INCIDENT_CAMERA_GROUP,
  getWidgetDefaultConfig,
  resolveGantryStandings,
} from '@irdashies/types';
import {
  useDashboard,
  useSessionCameraGroups,
  useTrackStateSelector,
} from '@irdashies/context';
import type { CameraGroup, TrackStateSnapshot } from '@irdashies/types';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { SettingsSection } from '../components/SettingSection';
import { SettingActionButton } from '../components/SettingActionButton';
import { SettingButtonGroupRow } from '../components/SettingButtonGroupRow';
import { SettingDivider } from '../components/SettingDivider';
import { SettingNumberRow } from '../components/SettingNumberRow';
import { SettingSelectRow } from '../components/SettingSelectRow';
import { SettingToggleRow } from '../components/SettingToggleRow';
import { DriverNameOptions } from '../components/DisplayOrderOptions';
import { GantryDockSettings } from './GantryDockSettings';
import { GantryStandingsSettings } from './GantryStandingsSettings';
import { GantryPitStopSettings } from './GantryPitStopSettings';
import {
  kphFromSpeed,
  resolveSpeedUnit,
  speedFromKph,
  type SpeedUnit,
} from '@irdashies/utils/units';
import { useT, type Translate } from '@irdashies/i18n';
import { SettingProps, settingPropFor } from '../components/SettingProp';

const SETTING_ID = 'gantry';
const SettingProp = settingPropFor(SETTING_ID);

const selectDisplayUnits = (snapshot: TrackStateSnapshot) =>
  snapshot.displayUnits;

// Thresholds are stored in km/h; only the inputs convert. Bounds round inward
// so a converted bound always lands back inside the stored range.
const toDisplay = (kph: number, unit: SpeedUnit) =>
  Math.round(speedFromKph(kph, unit));
const fromDisplay = (value: number, unit: SpeedUnit) =>
  Math.round(kphFromSpeed(value, unit));
const minToDisplay = (kph: number, unit: SpeedUnit) =>
  Math.ceil(speedFromKph(kph, unit));
const maxToDisplay = (kph: number, unit: SpeedUnit) =>
  Math.floor(speedFromKph(kph, unit));

const defaultConfig = getWidgetDefaultConfig('gantry');

type ThresholdKey =
  | 'slowSpeedThreshold'
  | 'slowDurationSeconds'
  | 'impactDecelKmhPerSec'
  | 'impactMinSpeed'
  | 'offTrackDurationSeconds'
  | 'pitEntryDurationSeconds'
  | 'cooldownSeconds';

interface ThresholdField {
  key: ThresholdKey;
  /** `label` and `description` are translation keys. */
  label: string;
  description: string;
  /** Bounds are always expressed in km/h for speed fields. */
  min: number;
  max: number;
  isSpeed?: boolean;
  isSeconds?: boolean;
  /**
   * A deceleration. Stored in km/h per second and converted to the selected
   * display unit per second, the same way speed fields are.
   */
  isRate?: boolean;
}

const thresholdFields: ThresholdField[] = [
  {
    key: 'slowSpeedThreshold',
    label: 'settings.slowSpeedThreshold.label',
    description: 'settings.slowSpeedThreshold.description',
    ...INCIDENT_THRESHOLD_BOUNDS.slowSpeedThreshold,
    isSpeed: true,
  },
  {
    key: 'slowDurationSeconds',
    label: 'settings.slowFor.label',
    description: 'settings.slowFor.description',
    ...INCIDENT_THRESHOLD_BOUNDS.slowDurationSeconds,
    isSeconds: true,
  },
  {
    key: 'impactDecelKmhPerSec',
    label: 'settings.crashImpactSeverity.label',
    description: 'settings.crashImpactSeverity.description',
    ...INCIDENT_THRESHOLD_BOUNDS.impactDecelKmhPerSec,
    isRate: true,
  },
  {
    key: 'impactMinSpeed',
    label: 'settings.crashMinimumSpeed.label',
    description: 'settings.crashMinimumSpeed.description',
    ...INCIDENT_THRESHOLD_BOUNDS.impactMinSpeed,
    isSpeed: true,
  },
  {
    key: 'offTrackDurationSeconds',
    label: 'settings.offTrackFor.label',
    description: 'settings.offTrackFor.description',
    ...INCIDENT_THRESHOLD_BOUNDS.offTrackDurationSeconds,
    isSeconds: true,
  },
  {
    key: 'pitEntryDurationSeconds',
    label: 'settings.pitEntryAfter.label',
    description: 'settings.pitEntryAfter.description',
    ...INCIDENT_THRESHOLD_BOUNDS.pitEntryDurationSeconds,
    isSeconds: true,
  },
  {
    key: 'cooldownSeconds',
    label: 'settings.perTypeCooldown.label',
    description: 'settings.perTypeCooldown.description',
    ...INCIDENT_THRESHOLD_BOUNDS.cooldownSeconds,
  },
];

/** `label` is a translation key. */
const RETENTION_OPTIONS = [
  { label: 'common:settingsPage.all', value: 'all' },
  { label: 'settings.last5', value: '5' },
  { label: 'settings.last10', value: '10' },
  { label: 'settings.last20', value: '20' },
];

const SPEED_UNIT_KEYS: Record<SpeedUnit, string> = {
  'km/h': 'common:unit.kilometresPerHour',
  mph: 'common:unit.milesPerHour',
};

const translateLabels = <O extends { label: string }>(
  options: readonly O[],
  t: Translate
): O[] => options.map((option) => ({ ...option, label: t(option.label) }));

/** The first sentence of a text; the rest goes behind "Why adjust this". */
const splitDescription = (text: string) => {
  const [summary, ...rest] = text.split(/\. |。(?=.)/);
  return { summary, details: rest.length > 0 ? text : undefined };
};

const toSessionRetention = (value: string): SessionRetention =>
  value === 'all' ? 'all' : (Number(value) as SessionRetention);

/**
 * Camera groups come from the live session, so the list is empty until a
 * session loads. The saved value is always offered so the current choice is
 * never silently dropped from the dropdown.
 */
const cameraGroupOptions = (
  groups: CameraGroup[] | undefined,
  selected: string
) => {
  const names = (groups ?? [])
    .map((group) => group?.GroupName?.trim())
    .filter((name): name is string => !!name);
  const unique = [
    ...new Set([DEFAULT_INCIDENT_CAMERA_GROUP, selected, ...names]),
  ]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'en'));
  return unique.map((name) => ({ label: name, value: name }));
};

interface YAxisModeOption {
  value: LapGraphYAxisMode;
  /** `label` and `description` are translation keys. */
  label: string;
  description: string;
}

const Y_AXIS_MODES: YAxisModeOption[] = [
  {
    value: 'trace',
    label: 'settings.raceTrace.label',
    description: 'settings.raceTrace.description',
  },
  {
    value: 'position',
    label: 'common:settingsPage.position',
    description: 'settings.position.description',
  },
  {
    value: 'gap',
    label: 'settings.gapToLeader.label',
    description: 'settings.gapToLeader.description',
  },
];

const yAxisModeButtons = Y_AXIS_MODES.map(({ value, label }) => ({
  value,
  label,
}));

/** `label` is a translation key. */
const axisFitButtons: { value: LapGraphAxisFit; label: string }[] = [
  { value: 'shown', label: 'settings.shownDrivers' },
  { value: 'all', label: 'settings.allDrivers' },
];

export const GantrySettings = memo(() => {
  const t = useT('widgets/gantry');
  const { currentDashboard } = useDashboard();
  const displayUnits = useTrackStateSelector(selectDisplayUnits); // 0 = imperial, 1 = metric
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === SETTING_ID
  ) as GantryWidgetSettings | undefined;
  const settings: GantryWidgetSettings = {
    enabled: savedSettings?.enabled ?? true,
    config:
      (savedSettings?.config as GantryWidgetSettings['config']) ??
      defaultConfig,
  };

  const [activeTab, setActiveTab] = useStoredTab('gantryTab', [
    'options',
    'standings',
    'incidents',
    'dock',
    'pitstops',
  ]);
  const [showDisabledHint, setShowDisabledHint] = useState(false);
  const cameraGroups = useSessionCameraGroups();

  if (!currentDashboard) return <>{t('common:action.loading')}</>;

  const config = settings.config;
  const unitSetting = config.speedUnit ?? 'auto';
  const speedUnit = resolveSpeedUnit(unitSetting, displayUnits);
  const unit = t(SPEED_UNIT_KEYS[speedUnit]);
  // The track-state channel only publishes while the sim is connected, so Auto
  // falls back to the shared default until then.
  const autoUnresolved = unitSetting === 'auto' && displayUnits === undefined;
  // A config saved before the lap graph settings existed has no block until the
  // migrator runs on the next dashboard load.
  const lapGraph = config.lapGraph ?? defaultConfig.lapGraph;
  const cameraGroup =
    config.incidentCameraGroup ?? DEFAULT_INCIDENT_CAMERA_GROUP;

  return (
    <BaseSettingsSection
      title={t('window.title')}
      description={t('settings.gantry.description')}
      settings={settings}
      widgetId={SETTING_ID}
    >
      {(handleConfigChange) => (
        <SettingProps
          widget={SETTING_ID}
          config={settings.config}
          onChange={handleConfigChange}
        >
          <div className="space-y-4">
            <SettingsTabBar>
              <TabButton
                id="options"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('common:settingsPage.tab.options')}
              </TabButton>
              <TabButton
                id="standings"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('settings.tab.standings')}
              </TabButton>
              <TabButton
                id="incidents"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('settings.tab.incidents')}
              </TabButton>
              <TabButton
                id="dock"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('settings.dockedPanels')}
              </TabButton>
              <TabButton
                id="pitstops"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('settings.pitStops.title')}
              </TabButton>
            </SettingsTabBar>

            <div>
              {activeTab === 'options' && (
                <>
                  <SettingsSection
                    title={t('common:settingsPage.widgetOptions')}
                    scaleWidgetId={SETTING_ID}
                  >
                    <SettingActionButton
                      title={t('settings.gantryWindow.title')}
                      description={t(
                        showDisabledHint
                          ? 'settings.gantryWindow.description.disabled'
                          : 'settings.gantryWindow.description'
                      )}
                      label={t('settings.gantryWindow.label')}
                      onClick={() =>
                        void window.raceControlBridge
                          ?.showGantryWindow()
                          .then((opened) => setShowDisabledHint(!opened))
                      }
                    />

                    <SettingProp path="window.alwaysOnTop" />

                    <SettingDivider />

                    <SettingProp path="cameraSelector.enabled" />
                    {(config.cameraSelector?.enabled ??
                      defaultConfig.cameraSelector.enabled) && (
                      <SettingProp path="cameraSelector.side" />
                    )}

                    <SettingDivider />

                    <SettingButtonGroupRow<GantryConfig['speedUnit']>
                      title={t('settings.speedUnits.title')}
                      description={
                        autoUnresolved
                          ? t('settings.speedUnits.description.auto', { unit })
                          : t('settings.speedUnits.description')
                      }
                      value={unitSetting}
                      options={[
                        { label: t('common:settingsPage.auto'), value: 'auto' },
                        { label: t(SPEED_UNIT_KEYS['km/h']), value: 'km/h' },
                        { label: t(SPEED_UNIT_KEYS.mph), value: 'mph' },
                      ]}
                      onChange={(v) => handleConfigChange({ speedUnit: v })}
                    />

                    <SettingDivider />

                    {resolveGantryStandings(currentDashboard).status !==
                      'ready' && (
                      <div className="py-2">
                        <DriverNameOptions
                          label={t('common:settingsPage.driverName')}
                          description={t('settings.driverName.description')}
                          value={config.driverNameFormat ?? 'surname'}
                          onChange={(driverNameFormat) =>
                            handleConfigChange({ driverNameFormat })
                          }
                        />
                      </div>
                    )}

                    <SettingSelectRow
                      title={t('settings.incidentCamera.title')}
                      description={t('settings.incidentCamera.description')}
                      value={cameraGroup}
                      options={cameraGroupOptions(cameraGroups, cameraGroup)}
                      onChange={(v) =>
                        handleConfigChange({ incidentCameraGroup: v })
                      }
                    />

                    <SettingSelectRow
                      title={t('settings.keepSessions.title')}
                      description={t('settings.keepSessions.description')}
                      value={String(config.sessionRetention)}
                      options={translateLabels(RETENTION_OPTIONS, t)}
                      onChange={(v) =>
                        handleConfigChange({
                          sessionRetention: toSessionRetention(v),
                        })
                      }
                    />
                  </SettingsSection>
                </>
              )}

              {activeTab === 'options' && (
                <SettingsSection title={t('settings.lapGraph')}>
                  <SettingButtonGroupRow<LapGraphYAxisMode>
                    title={t('settings.defaultYAxis.title')}
                    description={t('settings.defaultYAxis.description')}
                    value={lapGraph.yAxisMode}
                    options={translateLabels(yAxisModeButtons, t)}
                    onChange={(v) =>
                      handleConfigChange({
                        lapGraph: { ...lapGraph, yAxisMode: v },
                      })
                    }
                  />

                  <dl className="space-y-2 text-xs">
                    {Y_AXIS_MODES.map((mode) => {
                      const isActive = mode.value === lapGraph.yAxisMode;
                      return (
                        <div key={mode.value} className="flex gap-3">
                          <dt
                            className={`w-28 shrink-0 ${
                              isActive ? 'text-slate-300' : 'text-slate-500'
                            }`}
                          >
                            {t(mode.label)}
                          </dt>
                          <dd
                            className={
                              isActive ? 'text-slate-400' : 'text-slate-500'
                            }
                          >
                            {t(mode.description)}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>

                  <SettingDivider />

                  <SettingButtonGroupRow<LapGraphAxisFit>
                    title={t('settings.yAxisRange.title')}
                    description={t('settings.yAxisRange.description')}
                    value={lapGraph.axisFit === 'all' ? 'all' : 'shown'}
                    options={translateLabels(axisFitButtons, t)}
                    onChange={(v) =>
                      handleConfigChange({
                        lapGraph: { ...lapGraph, axisFit: v },
                      })
                    }
                  />

                  <SettingDivider />

                  <SettingNumberRow
                    title={t('settings.maxGapShownS.title')}
                    description={t(
                      'settings.maxGapShownS.description',
                      LAP_GRAPH_GAP_MAX_BOUNDS
                    )}
                    value={lapGraph.gapMaxSeconds ?? 0}
                    min={LAP_GRAPH_GAP_MAX_BOUNDS.min}
                    max={LAP_GRAPH_GAP_MAX_BOUNDS.max}
                    step={5}
                    onChange={(v) =>
                      handleConfigChange({
                        lapGraph: { ...lapGraph, gapMaxSeconds: v },
                      })
                    }
                  />

                  <SettingDivider />

                  <SettingNumberRow
                    title={t('settings.lapsShown.title')}
                    description={t(
                      'settings.lapsShown.description',
                      LAP_GRAPH_LAP_WINDOW_BOUNDS
                    )}
                    value={lapGraph.lapWindow}
                    min={LAP_GRAPH_LAP_WINDOW_BOUNDS.min}
                    max={LAP_GRAPH_LAP_WINDOW_BOUNDS.max}
                    step={5}
                    onChange={(v) =>
                      handleConfigChange({
                        lapGraph: { ...lapGraph, lapWindow: v },
                      })
                    }
                  />

                  <SettingDivider />

                  <SettingToggleRow
                    title={t('settings.pinCarsAutomatically.title')}
                    description={t('settings.pinCarsAutomatically.description')}
                    enabled={lapGraph.autoPin}
                    onToggle={(v) =>
                      handleConfigChange({
                        lapGraph: { ...lapGraph, autoPin: v },
                      })
                    }
                  />
                </SettingsSection>
              )}

              {activeTab === 'incidents' && (
                <SettingsSection title={t('settings.incidentDetection')}>
                  {thresholdFields.map((field) => {
                    const isSeconds =
                      field.isSeconds || field.key === 'cooldownSeconds';
                    // A deceleration rate scales with the speed unit, so it is
                    // converted like a speed and labelled per second.
                    const converts = field.isSpeed || field.isRate;
                    const label = t(field.label);
                    const title = field.isRate
                      ? t('settings.labelWithUnitPerSecond', { label, unit })
                      : field.isSpeed
                        ? t('settings.labelWithUnit', { label, unit })
                        : isSeconds
                          ? t('settings.labelWithSeconds', { label })
                          : label;
                    const { summary, details } = splitDescription(
                      t(field.description)
                    );

                    return (
                      <SettingNumberRow
                        key={field.key}
                        title={title}
                        description={summary}
                        details={details}
                        value={
                          converts
                            ? toDisplay(config[field.key], speedUnit)
                            : config[field.key]
                        }
                        min={
                          converts
                            ? minToDisplay(field.min, speedUnit)
                            : field.min
                        }
                        max={
                          converts
                            ? maxToDisplay(field.max, speedUnit)
                            : field.max
                        }
                        step={isSeconds ? 0.1 : field.isRate ? 10 : 1}
                        onChange={(v) =>
                          handleConfigChange({
                            [field.key]: converts
                              ? fromDisplay(v, speedUnit)
                              : v,
                          } as Partial<GantryConfig>)
                        }
                      />
                    );
                  })}
                </SettingsSection>
              )}

              {activeTab === 'standings' && <GantryStandingsSettings />}

              {activeTab === 'dock' && <GantryDockSettings />}

              {activeTab === 'pitstops' && <GantryPitStopSettings />}
            </div>
          </div>
        </SettingProps>
      )}
    </BaseSettingsSection>
  );
});
GantrySettings.displayName = 'GantrySettings';
