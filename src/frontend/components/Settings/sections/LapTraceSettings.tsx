import { importedLapSlots } from '@irdashies/utils/lapTrace/importedLapSlots';
import { useStoredTab } from '../hooks/useStoredTab';
import { useState, useEffect, useMemo, useRef } from 'react';
import { ArrowSquareOutIcon, UploadSimpleIcon } from '@phosphor-icons/react';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { ConfirmDialog } from '../components/ConfirmDialog';
import {
  LapTraceWidgetSettings,
  LayoutNode,
  getWidgetDefaultConfig,
  DEFAULT_AUDIO_OUTPUT_DEVICE_ID,
  DEFAULT_LAP_TRACE_LAYOUT_TREE,
  DEFAULT_LAP_TRACE_COLORS,
  normalizeLastCornerDisplayOrder,
  DEFAULT_LAP_TRACE_SOUND,
} from '@irdashies/types';
import type {
  LapTraceBestInfo,
  Garage61SearchInfo,
  LapTraceColors,
  LapTraceSoundCue,
  BrakeCueSound,
} from '@irdashies/types';
import {
  useActiveSimulator,
  useDashboard,
  useLapTraceStore,
} from '@irdashies/context';
import { useT } from '@irdashies/i18n';
import {
  effectiveReferenceSource,
  unavailableReferenceSources,
} from '@irdashies/domain/lapTrace/effectiveReferenceSource';
import type { LapTraceText } from '@irdashies/utils/lapTrace/lapTraceText';
import { MAX_METERS_BEHIND } from '@irdashies/utils/lapTrace/lapTraceWindow';
import { BRAKE_CUE_MIN_PEAK_DEFAULT } from '../../../domain/lapTrace/brakeCuePoints';
import { SettingDivider } from '../components/SettingDivider';
import { SettingsSection } from '../components/SettingSection';
import { SettingSliderRow } from '../components/SettingSliderRow';
import { SettingSelectRow } from '../components/SettingSelectRow';
import { SettingActionButton } from '../components/SettingActionButton';
import { SessionVisibility } from '../components/SessionVisibility';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { LapTraceHelp } from './LapTraceHelp';
import {
  playBrakeCue,
  setBrakeCueOutputDevice,
} from '@irdashies/utils/brakeCueAudio';
import { useAudioOutputDevices } from '../hooks/useAudioOutputDevices';
import { SortableList } from '../../SortableList';
import { DraggableSettingItem } from '../components/DraggableSettingItem';
import { SettingProps, settingPropFor } from '../components/SettingProp';
import { LayoutVisualizer } from './LayoutVisualizer';
import {
  LAP_TRACE_ELEMENTS,
  lapTraceBarSide,
  resolveLapTraceLayoutTree,
} from '../../LapTrace/layoutTree';
import {
  isEmptyLayoutTree,
  layoutTreeHas,
  withoutRepeatedElements,
} from '@irdashies/domain/layoutTree';

const SETTING_ID = 'laptrace';
const SettingProp = settingPropFor(SETTING_ID);

/** Garage 61's lap search, unfiltered. */
const GARAGE61_LAPS_URL = 'https://garage61.net/app/laps/';

/**
 * The same search narrowed to one track and car. The ids are Garage 61's own,
 * translated from iRacing's by the bridge — iRacing's ids mean nothing here,
 * which is why an earlier build of this link landed on the wrong combination.
 * The trailing matrix parameters are Garage 61's own filter defaults: all
 * drivers, no lap-time bounds.
 */
export const garage61LapsUrl = ({
  trackId,
  carId,
}: Garage61SearchInfo): string =>
  `https://garage61.net/app/laps/${trackId}/${carId};a=-1;bw=0,;bp=,0`;

type Garage61Status =
  | {
      kind: 'success';
      label: string;
      lapTimeSec: number;
      driver?: string;
      car?: string;
      track?: string;
    }
  | { kind: 'error'; message: LapTraceText }
  | null;

type IbtStatus =
  | {
      kind: 'success';
      label: string;
      lapTimeSec: number;
      fileName: string;
      driver?: string;
      car?: string;
      track?: string;
    }
  | { kind: 'error'; message: LapTraceText }
  | null;

/** Format seconds as M:SS.mmm for the imported-lap readout. */
const formatLapTime = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds <= 0) return '--';
  const minutes = Math.floor(seconds / 60);
  const rest = (seconds - minutes * 60).toFixed(3).padStart(6, '0');
  return `${minutes}:${rest}`;
};

const defaultConfig = getWidgetDefaultConfig('laptrace');

const TABS = [
  'layout',
  'reference',
  'trace',
  'corner',
  'braking',
  'styling',
  'visibility',
  'help',
] as const;

const LAST_CORNER_DISPLAY_LABEL_KEYS = {
  corner: 'settings.column.corner',
  cornerTime: 'settings.column.cornerTime',
  cornerTimeDelta: 'settings.column.cornerTimeDelta',
  brakePointDelta: 'settings.column.brakePointDelta',
  apexSpeedDelta: 'settings.column.minSpeedDelta',
} as const;

/** A compact labelled colour swatch, two of which sit per row in the grid. */
const ColorField = ({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) => (
  <label className="flex items-center gap-2 text-xs text-slate-400">
    <input
      type="color"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-6 w-8 flex-none rounded bg-slate-700 cursor-pointer"
    />
    <span className="truncate">{label}</span>
  </label>
);

/**
 * The editable plot colours, in display order (two per row). 'car line' is
 * not one of the LapTraceColors — it is its own top-level config field — so
 * each entry says which handler it feeds instead of assuming a colours key.
 */
type ColorFieldSpec =
  | { kind: 'color'; key: keyof LapTraceColors; labelKey: string }
  | { kind: 'carLine'; labelKey: string };

const COLOR_FIELDS: ColorFieldSpec[] = [
  {
    kind: 'color',
    key: 'referenceThrottle',
    labelKey: 'settings.channel.refThrottle',
  },
  {
    kind: 'color',
    key: 'ghostThrottle',
    labelKey: 'common:settingsPage.throttle',
  },
  {
    kind: 'color',
    key: 'referenceBrake',
    labelKey: 'settings.channel.refBrake',
  },
  { kind: 'color', key: 'ghostBrake', labelKey: 'common:settingsPage.brake' },
  {
    kind: 'color',
    key: 'referenceSpeed',
    labelKey: 'settings.channel.refSpeed',
  },
  { kind: 'color', key: 'ghostSpeed', labelKey: 'common:settingsPage.speed' },
  {
    kind: 'color',
    key: 'referenceThrottleFill',
    labelKey: 'settings.color.throttleFill',
  },
  {
    kind: 'color',
    key: 'referenceBrakeFill',
    labelKey: 'settings.color.brakeFill',
  },
  { kind: 'color', key: 'abs', labelKey: 'settings.color.abs' },
  { kind: 'color', key: 'absFill', labelKey: 'settings.color.absFill' },
  {
    kind: 'color',
    key: 'throttleMarker',
    labelKey: 'settings.color.throttleMarker',
  },
  { kind: 'color', key: 'brakeMarker', labelKey: 'settings.color.brakeMarker' },
  { kind: 'carLine', labelKey: 'settings.color.carLine' },
  { kind: 'color', key: 'grid', labelKey: 'settings.color.gridLine' },
];

/** The four countdown tones, in play order. */
const SOUND_CUES: { key: BrakeCueSound; labelKey: string }[] = [
  { key: 'count3', labelKey: 'settings.sound.at3Seconds' },
  { key: 'count2', labelKey: 'settings.sound.at2Seconds' },
  { key: 'count1', labelKey: 'settings.sound.at1Second' },
  { key: 'brake', labelKey: 'settings.sound.atBrakePoint' },
];

const OSCILLATOR_TYPES: { labelKey: string; value: OscillatorType }[] = [
  { labelKey: 'settings.waveform.sine', value: 'sine' },
  { labelKey: 'settings.waveform.triangle', value: 'triangle' },
  { labelKey: 'settings.waveform.square', value: 'square' },
  { labelKey: 'settings.waveform.sawtooth', value: 'sawtooth' },
];

export const LapTraceSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/laptrace');
  const { currentDashboard } = useDashboard();

  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as LapTraceWidgetSettings | undefined;

  const settings: LapTraceWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config:
      (savedSettings?.config as LapTraceWidgetSettings['config']) ??
      defaultConfig,
  };

  // The same tree the overlay draws. Configs saved before the layout editor
  // got theirs from the dashboard-load migration.
  const currentTree = useMemo(
    () => resolveLapTraceLayoutTree(settings.config.layoutTree),
    [settings.config.layoutTree]
  );
  const cornersInLayout = layoutTreeHas(currentTree, 'corners');
  const cornerSpeedsInLayout = layoutTreeHas(currentTree, 'cornerSpeeds');
  const barsInLayout = layoutTreeHas(currentTree, 'brakeCue');
  const barSide = lapTraceBarSide(
    withoutRepeatedElements(currentTree),
    !!settings.config.brakeCueForceLine
  );

  const [activeTab, setActiveTab] = useStoredTab('lapTraceTab', TABS);

  // The session best is LMU's alone: under iRacing it is not offered, and a
  // saved choice of it shows, and works, as the personal best.
  const simulator = useActiveSimulator();
  const referenceSource = effectiveReferenceSource(
    settings.config.referenceSource ?? defaultConfig.referenceSource,
    simulator
  );

  const [garage61Status, setGarage61Status] = useState<Garage61Status>(null);
  const [ibtStatus, setIbtStatus] = useState<IbtStatus>(null);
  const [ibtImporting, setIbtImporting] = useState(false);
  const [confirmingResetBest, setConfirmingResetBest] = useState(false);
  const [optimalResetTarget, setOptimalResetTarget] =
    useState<LapTraceBestInfo | null>(null);
  /** The lap that could not be deleted. */
  const [optimalResetError, setOptimalResetError] =
    useState<LapTraceBestInfo | null>(null);
  const [confirmingResetSession, setConfirmingResetSession] = useState(false);
  const [resetSessionErrorKey, setResetSessionErrorKey] = useState<
    string | null
  >(null);
  const [bestLapInfo, setBestLapInfo] = useState<LapTraceBestInfo | null>(null);
  // Null until a session names a track and car that both appear in the
  // bundled id table; the link falls back to the unfiltered search until then.
  const [garage61SearchInfo, setGarage61SearchInfo] =
    useState<Garage61SearchInfo | null>(null);

  // Settings has no live session of its own, so it polls main for the current
  // track/car and whether a best is stored — enough to label and enable the
  // reset control. Session info changes rarely, so a slow poll is plenty.
  useEffect(() => {
    const bridge = window.lapTraceBridge;
    if (!bridge?.getCurrentBestLapInfo) return;
    let cancelled = false;
    const refresh = () => {
      bridge
        .getCurrentBestLapInfo()
        .then((info) => {
          if (!cancelled) setBestLapInfo(info);
        })
        .catch(() => {
          if (!cancelled) setBestLapInfo(null);
        });
      bridge
        .getGarage61SearchInfo()
        .then((info) => {
          if (!cancelled) setGarage61SearchInfo(info);
        })
        .catch(() => {
          if (!cancelled) setGarage61SearchInfo(null);
        });
    };
    refresh();
    const interval = setInterval(refresh, 2000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  // Only enumerated once the countdown is switched on: enumerateDevices() is a
  // permission-gated system call, so a user who never wants cues never makes it.
  const audioOutputDevices = useAudioOutputDevices(
    !!settings.config.brakeCueAudio
  );
  const selectedAudioDeviceId =
    settings.config.brakeCueOutputDeviceId ?? DEFAULT_AUDIO_OUTPUT_DEVICE_ID;

  // Settings is its own renderer with its own audio context, so it has to be
  // routed too — otherwise "Test sound" would prove the tones but not the
  // device the user just picked.
  useEffect(() => {
    setBrakeCueOutputDevice(selectedAudioDeviceId);
  }, [selectedAudioDeviceId]);

  const audioDeviceOptions = useMemo(() => {
    const options = [
      {
        label: t('settings.audioDevice.default'),
        value: DEFAULT_AUDIO_OUTPUT_DEVICE_ID,
      },
      ...audioOutputDevices.map((device) => ({
        label: device.label,
        value: device.deviceId,
      })),
    ];
    // A headset chosen earlier and since unplugged still has to appear, or the
    // picker would read "Default" while the saved config says otherwise.
    if (!options.some((option) => option.value === selectedAudioDeviceId)) {
      options.push({
        label: t('settings.audioDevice.notConnected'),
        value: selectedAudioDeviceId,
      });
    }
    return options;
  }, [audioOutputDevices, selectedAudioDeviceId, t]);

  const layoutElements = useMemo(
    () =>
      LAP_TRACE_ELEMENTS.map(({ id, labelKey }) => ({
        id,
        label: t(labelKey),
      })),
    [t]
  );

  /** The names a sentence about the current track and car needs. */
  const trackAndCar = ({ trackName, carName }: LapTraceBestInfo) => ({
    track: trackName || t('settings.thisTrack'),
    car: carName || t('settings.thisCar'),
  });

  const testCueTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(
    () => () => {
      for (const timer of testCueTimers.current) clearTimeout(timer);
    },
    []
  );

  /**
   * Plays the four cues a second apart at the configured volume. The click is a
   * real user gesture, so this always sounds here — it proves the tones and the
   * volume, not the overlay's own audio path, which is a separate renderer.
   */
  const playTestCues = () => {
    const volume = settings.config.brakeCueVolume ?? 0.6;
    const cues = settings.config.sound ?? DEFAULT_LAP_TRACE_SOUND;
    playBrakeCue('count3', volume, cues);
    testCueTimers.current.push(
      setTimeout(() => playBrakeCue('count2', volume, cues), 1000),
      setTimeout(() => playBrakeCue('count1', volume, cues), 2000),
      setTimeout(() => playBrakeCue('brake', volume, cues), 3000)
    );
  };

  useEffect(() => {
    const bridge = window.lapTraceBridge;
    if (!bridge) return;
    bridge
      .getLapTrace(
        importedLapSlots.garage61.trackId,
        importedLapSlots.garage61.carPath,
        'garage61'
      )
      .then((record) => {
        if (record)
          setGarage61Status({
            kind: 'success',
            label: record.source.label,
            lapTimeSec: record.lapTimeSec,
            driver: record.source.driver,
            car: record.source.car,
            track: record.source.track,
          });
      })
      .catch(() => {
        // Best-effort — this only seeds the "currently imported" display.
      });
  }, []);

  const handleImportGarage61 = async () => {
    const bridge = window.lapTraceBridge;
    if (!bridge) return;
    const result = await useLapTraceStore.getState().importGarage61Lap(bridge);
    if (result.ok === 'cancelled') return;
    setGarage61Status(
      result.ok
        ? {
            kind: 'success',
            label: result.label,
            lapTimeSec: result.lapTimeSec,
            driver: result.driver,
            car: result.car,
            track: result.track,
          }
        : { kind: 'error', message: result.error }
    );
  };

  const handleImportIbt = async () => {
    const bridge = window.lapTraceBridge;
    if (!bridge) return;
    setIbtImporting(true);
    try {
      const result = await useLapTraceStore.getState().importIbtLap(bridge);
      if (result.ok === 'cancelled') return;
      setIbtStatus(
        result.ok
          ? {
              kind: 'success',
              label: result.label,
              lapTimeSec: result.lapTimeSec,
              fileName: result.fileName,
              driver: result.driver,
              car: result.car,
              track: result.track,
            }
          : { kind: 'error', message: result.error }
      );
    } finally {
      setIbtImporting(false);
    }
  };

  const handleClearGarage61 = async () => {
    const bridge = window.lapTraceBridge;
    if (!bridge) return;
    await useLapTraceStore.getState().discardImportedLap(bridge, 'garage61');
    setGarage61Status(null);
  };

  const handleClearIbt = async () => {
    const bridge = window.lapTraceBridge;
    if (!bridge) return;
    await useLapTraceStore.getState().discardImportedLap(bridge, 'manual');
    setIbtStatus(null);
  };

  const handleResetBestLap = () => {
    // The overlay window owns the live track/car, so it does the actual clear
    // and threshold reset; here we just ask every window to do so.
    window.lapTraceBridge?.requestClearBestLap?.();
    setConfirmingResetBest(false);
    // Reflect the deletion right away; the next poll re-confirms from disk.
    setBestLapInfo((info) => (info ? { ...info, hasBest: false } : info));
  };

  const handleResetOptimalLap = async () => {
    const target = optimalResetTarget;
    setOptimalResetTarget(null);
    if (!target) return;
    const accepted = await window.lapTraceBridge
      ?.requestClearOptimalLap?.({
        trackId: target.trackId,
        carPath: target.carPath,
      })
      .catch(() => false);
    if (!accepted) {
      setOptimalResetError(target);
      return;
    }
    setOptimalResetError(null);
    setBestLapInfo((info) =>
      info && info.trackId === target.trackId && info.carPath === target.carPath
        ? { ...info, hasOptimal: false }
        : info
    );
  };

  const handleResetSessionBest = async () => {
    setConfirmingResetSession(false);
    const keyId = bestLapInfo?.sessionBestKey;
    const bridge = window.lapTraceBridge;
    if (!keyId || !bridge?.clearSessionBest) return;
    try {
      const cleared = await bridge.clearSessionBest(keyId);
      if (!cleared) {
        const info = await bridge.getCurrentBestLapInfo().catch(() => null);
        setBestLapInfo(info);
        setResetSessionErrorKey(
          info?.sessionBestKey === keyId && !info.hasSessionBest
            ? null
            : 'settings.optimalLap.nothingDeleted'
        );
        return;
      }
      setResetSessionErrorKey(null);
      setBestLapInfo((info) =>
        info?.sessionBestKey === keyId
          ? { ...info, hasSessionBest: false }
          : info
      );
    } catch {
      setResetSessionErrorKey('settings.sessionBest.deleteFailed');
    }
  };

  if (!currentDashboard) return <>{t('common:action.loading')}</>;

  return (
    <BaseSettingsSection
      hidePositionReset={activeTab === 'help'}
      title={t('settings.page.title')}
      description={t('settings.page.description')}
      settings={settings}
      widgetId={widgetId}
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
                id="layout"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('common:settingsPage.tab.layout')}
              </TabButton>
              <TabButton
                id="reference"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('settings.tab.reference')}
              </TabButton>
              <TabButton
                id="trace"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('settings.tab.trace')}
              </TabButton>
              <TabButton
                id="corner"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('settings.tab.corner')}
              </TabButton>
              <TabButton
                id="braking"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('settings.tab.braking')}
              </TabButton>
              <TabButton
                id="styling"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('common:settingsPage.tab.styling')}
              </TabButton>
              <TabButton
                id="visibility"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('common:settingsPage.tab.visibility')}
              </TabButton>
              <TabButton
                id="help"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('settings.tab.help')}
              </TabButton>
            </SettingsTabBar>

            <div>
              {activeTab === 'layout' && (
                <SettingsSection title={t('common:settingsPage.layoutEditor')}>
                  <p className="text-xs text-slate-400">
                    {t('settings.layoutEditor.description')}
                  </p>
                  {isEmptyLayoutTree(currentTree) ? (
                    <div className="h-[450px] flex items-center justify-center bg-slate-900 border border-slate-700 rounded text-sm text-slate-400">
                      {t('settings.layoutEditor.empty')}
                    </div>
                  ) : (
                    <LayoutVisualizer
                      tree={currentTree}
                      onChange={(layoutTree: LayoutNode) =>
                        handleConfigChange({ layoutTree })
                      }
                      availableWidgets={layoutElements}
                      resizable
                    />
                  )}

                  <SettingActionButton
                    label={t('common:settingsPage.resetToDefaultLayout')}
                    onClick={() =>
                      handleConfigChange({
                        layoutTree: DEFAULT_LAP_TRACE_LAYOUT_TREE,
                      })
                    }
                  />
                </SettingsSection>
              )}

              {activeTab === 'reference' && (
                <SettingsSection title={t('settings.referenceLap.title')}>
                  <SettingProp
                    path="referenceSource"
                    hideOptions={unavailableReferenceSources(simulator)}
                    fallbackValue={referenceSource}
                  />
                  {referenceSource === 'session' && (
                    <>
                      <SettingProp path="sessionBestMaxDrivers" />
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm text-slate-500">
                          {!bestLapInfo
                            ? t('settings.sessionBest.startDriving')
                            : !bestLapInfo.hasSessionBest
                              ? t(
                                  'settings.sessionBest.none',
                                  trackAndCar(bestLapInfo)
                                )
                              : confirmingResetSession
                                ? t(
                                    'settings.sessionBest.confirmDelete',
                                    trackAndCar(bestLapInfo)
                                  )
                                : t('settings.sessionBest.description')}
                        </p>
                        <div className="flex items-center gap-2 flex-none">
                          {confirmingResetSession &&
                          bestLapInfo?.hasSessionBest ? (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleResetSessionBest()}
                                className="text-xs text-red-400 hover:text-red-300 underline underline-offset-2 transition-colors cursor-pointer"
                              >
                                {t('common:action.delete')}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmingResetSession(false)}
                                className="text-xs text-slate-400 hover:text-white transition-colors cursor-pointer"
                              >
                                {t('common:action.cancel')}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              disabled={!bestLapInfo?.hasSessionBest}
                              onClick={() => {
                                setResetSessionErrorKey(null);
                                setConfirmingResetSession(true);
                              }}
                              className="text-xs text-slate-300 hover:text-white hover:bg-settings-hover rounded px-2 py-1 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-slate-300"
                            >
                              {t('settings.sessionBest.reset')}
                            </button>
                          )}
                        </div>
                      </div>
                      {resetSessionErrorKey && (
                        <p role="alert" className="text-xs text-red-400">
                          {t(resetSessionErrorKey)}
                        </p>
                      )}
                    </>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm text-slate-500">
                      {!bestLapInfo
                        ? t('settings.bestLap.startDriving')
                        : !bestLapInfo.hasBest
                          ? t('settings.bestLap.none', trackAndCar(bestLapInfo))
                          : confirmingResetBest
                            ? t(
                                'settings.bestLap.confirmDelete',
                                trackAndCar(bestLapInfo)
                              )
                            : t('settings.bestLap.description')}
                    </p>
                    <div className="flex items-center gap-2 flex-none">
                      {confirmingResetBest && bestLapInfo?.hasBest ? (
                        <>
                          <button
                            type="button"
                            onClick={handleResetBestLap}
                            className="text-xs text-red-400 hover:text-red-300 underline underline-offset-2 transition-colors cursor-pointer"
                          >
                            {t('common:action.delete')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmingResetBest(false)}
                            className="text-xs text-slate-400 hover:text-white transition-colors cursor-pointer"
                          >
                            {t('common:action.cancel')}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={!bestLapInfo?.hasBest}
                          onClick={() => setConfirmingResetBest(true)}
                          className="text-xs text-slate-300 hover:text-white hover:bg-settings-hover rounded px-2 py-1 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-slate-300"
                        >
                          {t('settings.bestLap.reset')}
                        </button>
                      )}
                    </div>
                  </div>

                  {referenceSource === 'optimal' && (
                    <>
                      <p className="text-xs text-slate-400">
                        {t('settings.optimalLap.info')}
                      </p>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm text-slate-500">
                          {optimalResetError
                            ? t(
                                'settings.optimalLap.deleteFailed',
                                trackAndCar(optimalResetError)
                              )
                            : !bestLapInfo
                              ? t('settings.optimalLap.startDriving')
                              : !bestLapInfo.hasOptimal
                                ? t(
                                    'settings.optimalLap.none',
                                    trackAndCar(bestLapInfo)
                                  )
                                : t('settings.optimalLap.description')}
                        </p>
                        <div className="flex items-center gap-2 flex-none">
                          <button
                            type="button"
                            disabled={!bestLapInfo?.hasOptimal}
                            onClick={() => {
                              setOptimalResetError(null);
                              setOptimalResetTarget(bestLapInfo);
                            }}
                            className="text-xs text-slate-300 hover:text-white hover:bg-settings-hover rounded px-2 py-1 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-slate-300"
                          >
                            {t('settings.optimalLap.reset')}
                          </button>
                          <ConfirmDialog
                            isOpen={optimalResetTarget !== null}
                            title={t('settings.optimalLap.delete.title')}
                            message={
                              optimalResetTarget
                                ? t(
                                    'settings.optimalLap.delete.message',
                                    trackAndCar(optimalResetTarget)
                                  )
                                : ''
                            }
                            confirmText={t('common:action.delete')}
                            onConfirm={() => void handleResetOptimalLap()}
                            onCancel={() => setOptimalResetTarget(null)}
                          />
                        </div>
                      </div>
                    </>
                  )}

                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm text-slate-500">
                        {t('settings.garage61.description')}
                      </p>
                      {garage61Status?.kind === 'success' && (
                        <div className="text-xs text-emerald-400 mt-1 space-y-0.5">
                          <p className="font-semibold text-slate-300">
                            {t('settings.imported.label')}
                          </p>
                          <p>
                            <span className="text-slate-400">
                              {t('settings.imported.lapTime')}
                            </span>{' '}
                            {formatLapTime(garage61Status.lapTimeSec)}
                          </p>
                          {garage61Status.driver && (
                            <p>
                              <span className="text-slate-400">
                                {t('settings.imported.driver')}
                              </span>{' '}
                              {garage61Status.driver}
                            </p>
                          )}
                          {garage61Status.car && (
                            <p>
                              <span className="text-slate-400">
                                {t('settings.imported.car')}
                              </span>{' '}
                              {garage61Status.car}
                            </p>
                          )}
                          {garage61Status.track && (
                            <p>
                              <span className="text-slate-400">
                                {t('settings.imported.track')}
                              </span>{' '}
                              {garage61Status.track}
                            </p>
                          )}
                          {!garage61Status.driver &&
                            !garage61Status.car &&
                            !garage61Status.track && (
                              <p>{garage61Status.label}</p>
                            )}
                        </div>
                      )}
                      {garage61Status?.kind === 'error' && (
                        <p className="text-xs text-red-400 mt-1">
                          {t(
                            garage61Status.message.key,
                            garage61Status.message.values ?? {}
                          )}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 flex-none">
                      <a
                        href={
                          garage61SearchInfo
                            ? garage61LapsUrl(garage61SearchInfo)
                            : GARAGE61_LAPS_URL
                        }
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1.5 text-xs text-slate-300 hover:text-white hover:bg-settings-hover rounded px-2 py-1 transition-colors cursor-pointer"
                      >
                        <ArrowSquareOutIcon size={13} />
                        {t('settings.garage61.findLaps')}
                      </a>
                      {garage61Status?.kind === 'success' && (
                        <button
                          type="button"
                          onClick={handleClearGarage61}
                          className="text-xs text-red-400 hover:text-red-300 underline underline-offset-2 transition-colors cursor-pointer"
                        >
                          {t('common:action.clear')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleImportGarage61}
                        className="flex items-center gap-1.5 text-xs text-slate-300 hover:text-white hover:bg-settings-hover rounded px-2 py-1 transition-colors cursor-pointer"
                      >
                        <UploadSimpleIcon size={13} />
                        {t('settings.importGarage61Lap')}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-sm text-slate-500">
                        {t('settings.ibt.description')}
                      </p>
                      {ibtStatus?.kind === 'success' && (
                        <div className="text-xs text-emerald-400 mt-1 space-y-0.5">
                          <p className="font-semibold text-slate-300">
                            {t('settings.imported.label')}
                          </p>
                          <p>
                            <span className="text-slate-400">
                              {t('settings.imported.lapTime')}
                            </span>{' '}
                            {formatLapTime(ibtStatus.lapTimeSec)}
                          </p>
                          {ibtStatus.driver && (
                            <p>
                              <span className="text-slate-400">
                                {t('settings.imported.driver')}
                              </span>{' '}
                              {ibtStatus.driver}
                            </p>
                          )}
                          {ibtStatus.car && (
                            <p>
                              <span className="text-slate-400">
                                {t('settings.imported.car')}
                              </span>{' '}
                              {ibtStatus.car}
                            </p>
                          )}
                          {ibtStatus.track && (
                            <p>
                              <span className="text-slate-400">
                                {t('settings.imported.track')}
                              </span>{' '}
                              {ibtStatus.track}
                            </p>
                          )}
                          <p className="text-slate-500">{ibtStatus.fileName}</p>
                        </div>
                      )}
                      {ibtStatus?.kind === 'error' && (
                        <p className="text-xs text-red-400 mt-1">
                          {t(
                            ibtStatus.message.key,
                            ibtStatus.message.values ?? {}
                          )}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 flex-none">
                      {ibtStatus?.kind === 'success' && (
                        <button
                          type="button"
                          onClick={handleClearIbt}
                          className="text-xs text-red-400 hover:text-red-300 underline underline-offset-2 transition-colors cursor-pointer"
                        >
                          {t('common:action.clear')}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleImportIbt}
                        disabled={ibtImporting}
                        className="flex items-center gap-1.5 text-xs text-slate-300 hover:text-white hover:bg-settings-hover rounded px-2 py-1 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-default"
                      >
                        <UploadSimpleIcon size={13} />
                        {t(
                          ibtImporting
                            ? 'settings.importing'
                            : 'settings.importIbtLap'
                        )}
                      </button>
                    </div>
                  </div>
                </SettingsSection>
              )}

              {activeTab === 'trace' && (
                <SettingsSection title={t('settings.distance')}>
                  <SettingSliderRow
                    title={t('settings.distanceBehind.title')}
                    description={t('settings.distanceBehind.description')}
                    value={settings.config.metersBehind}
                    units={t('common:unit.metre')}
                    min={50}
                    max={MAX_METERS_BEHIND}
                    step={50}
                    onChange={(v) => handleConfigChange({ metersBehind: v })}
                  />

                  <SettingProp path="metersAhead" />
                </SettingsSection>
              )}

              {activeTab === 'trace' && (
                <SettingsSection title={t('settings.channels')}>
                  <SettingProp path="showThrottle" />

                  <SettingProp path="showBrake" />

                  <SettingProp path="showSpeed" />

                  <SettingProp path="showGearLabels" />

                  <SettingProp path="showBrakePointMarkers" />

                  <SettingProp path="showThrottlePointMarkers" />

                  <SettingProp path="showGhost" />

                  <SettingProp path="showAbs" />

                  {(settings.config.showAbs ?? true) && (
                    <SettingsSection>
                      <SettingProp path="absStyle" />
                      <SettingProp path="showAbsBar" />
                    </SettingsSection>
                  )}

                  <SettingProp path="referenceFilled" />
                </SettingsSection>
              )}

              {activeTab === 'corner' && (
                <SettingsSection title={t('settings.lastCorner')}>
                  {!cornersInLayout && (
                    <p className="text-xs text-slate-400">
                      {t('settings.lastCorner.description')}
                    </p>
                  )}

                  {cornersInLayout && (
                    <>
                      <div className="mt-4">
                        <h3 className="text-sm font-medium text-slate-200">
                          {t('settings.cornerHistoryColumnOrder')}
                        </h3>
                        <p className="mt-1 mb-3 text-xs text-slate-400">
                          {t('settings.cornerHistoryColumnOrder.description')}
                        </p>
                        <SortableList
                          items={normalizeLastCornerDisplayOrder(
                            settings.config.lastCornerDisplayOrder
                          ).map((id) => ({
                            id,
                            label: t(LAST_CORNER_DISPLAY_LABEL_KEYS[id]),
                          }))}
                          onReorder={(items) =>
                            handleConfigChange({
                              lastCornerDisplayOrder: items.map(
                                (item) => item.id
                              ),
                            })
                          }
                          renderItem={(item, sortableProps) => (
                            <DraggableSettingItem
                              key={item.id}
                              label={item.label}
                              enabled={
                                item.id === 'corner' ||
                                (item.id === 'cornerTime' &&
                                  settings.config.showLastCornerTotalTime) ||
                                (item.id === 'cornerTimeDelta' &&
                                  settings.config.showLastCornerTime) ||
                                (item.id === 'brakePointDelta' &&
                                  settings.config.showLastCornerBrakeDelta) ||
                                (item.id === 'apexSpeedDelta' &&
                                  settings.config.showLastCornerApexSpeed)
                              }
                              showToggle={item.id !== 'corner'}
                              onToggle={(enabled) => {
                                if (item.id === 'corner') return;
                                if (item.id === 'cornerTime') {
                                  handleConfigChange({
                                    showLastCornerTotalTime: enabled,
                                  });
                                } else if (item.id === 'cornerTimeDelta') {
                                  handleConfigChange({
                                    showLastCornerTime: enabled,
                                  });
                                } else if (item.id === 'brakePointDelta') {
                                  handleConfigChange({
                                    showLastCornerBrakeDelta: enabled,
                                  });
                                } else {
                                  handleConfigChange({
                                    showLastCornerApexSpeed: enabled,
                                  });
                                }
                              }}
                              sortableProps={sortableProps}
                            />
                          )}
                        />
                      </div>

                      <SettingProp path="lastCornerLabelStyle" />

                      <SettingProp path="lastCornerSpeedUnit" />

                      <SettingProp path="lastCornerFlashFaster" />

                      {/* In every placement: above or below the trace too, a
                        tall enough widget shows each of these rows. */}
                      <SettingProp path="lastCornerCount" />
                    </>
                  )}
                </SettingsSection>
              )}

              {activeTab === 'corner' && (
                <SettingsSection title={t('settings.cornerSpeeds')}>
                  <p className="text-xs text-slate-400">
                    {t('settings.cornerSpeeds.description')}
                  </p>
                  {cornerSpeedsInLayout && (
                    <>
                      {/* One unit for both; Last Corner shows it when it is
                        in the layout. */}
                      {!cornersInLayout && (
                        <SettingProp path="lastCornerSpeedUnit" />
                      )}
                      <SettingProp path="cornerSpeedsColorComparison" />
                    </>
                  )}
                </SettingsSection>
              )}

              {activeTab === 'braking' && (
                <SettingsSection title={t('settings.countdown.title')}>
                  {/* Not nested under either toggle below: this threshold decides
                    what counts as a braking zone for the countdown AND for the
                    Last Corner brake-distance delta. */}
                  <SettingSliderRow
                    title={t('settings.minimumBrakePressure.title')}
                    description={t('settings.minimumBrakePressure.description')}
                    value={Math.round(
                      (settings.config.brakeCueMinPeak ??
                        BRAKE_CUE_MIN_PEAK_DEFAULT) * 100
                    )}
                    units="%"
                    min={0}
                    max={25}
                    step={1}
                    onChange={(v) =>
                      handleConfigChange({ brakeCueMinPeak: v / 100 })
                    }
                  />

                  {/* Shown and placed from the Layout tab. Beside the trace
                    it is a column of 4 bars, so only then does the end the
                    final bar sits at mean anything. */}
                  {barsInLayout ? (
                    <>
                      <SettingProp path="brakeCueForceLine" />
                      {(barSide === 'left' || barSide === 'right') && (
                        <SettingProp path="brakeCueLastBar" />
                      )}
                    </>
                  ) : (
                    <p className="text-xs text-slate-400">
                      {t('settings.countdown.description')}
                    </p>
                  )}

                  <SettingProp path="brakeCueAudio" />

                  {settings.config.brakeCueAudio &&
                    (() => {
                      const soundCfg =
                        settings.config.sound ?? DEFAULT_LAP_TRACE_SOUND;
                      const updateCue = (
                        key: BrakeCueSound,
                        patch: Partial<LapTraceSoundCue>
                      ) =>
                        handleConfigChange({
                          sound: {
                            ...soundCfg,
                            [key]: { ...soundCfg[key], ...patch },
                          },
                        });
                      return (
                        <>
                          <SettingSelectRow
                            title={t('settings.audioDevice.title')}
                            description={t('settings.audioDevice.description')}
                            value={selectedAudioDeviceId}
                            options={audioDeviceOptions}
                            onChange={(v) =>
                              handleConfigChange({ brakeCueOutputDeviceId: v })
                            }
                          />

                          <SettingSliderRow
                            title={t('settings.cueVolume.title')}
                            description={t('settings.cueVolume.description')}
                            value={Math.round(
                              (settings.config.brakeCueVolume ?? 0.6) * 100
                            )}
                            units="%"
                            min={0}
                            max={100}
                            step={5}
                            onChange={(v) =>
                              handleConfigChange({ brakeCueVolume: v / 100 })
                            }
                          />

                          <SettingProp path="brakeCueLeadSec" />

                          {SOUND_CUES.map(({ key, labelKey }) => {
                            const cue = soundCfg[key];
                            return (
                              <fieldset
                                key={key}
                                className="space-y-3 border-t border-slate-700 pt-4"
                              >
                                <legend className="pr-3 text-sm font-semibold text-slate-200">
                                  {t(labelKey)}
                                </legend>
                                <div className="space-y-3 pl-4">
                                  <SettingSliderRow
                                    title={t('settings.frequency')}
                                    value={Math.round(cue.frequency)}
                                    units={t('common:unit.hertz')}
                                    min={200}
                                    max={2000}
                                    step={10}
                                    onChange={(v) =>
                                      updateCue(key, { frequency: v })
                                    }
                                  />
                                  <SettingSelectRow<OscillatorType>
                                    title={t('settings.waveform.title')}
                                    value={cue.type}
                                    options={OSCILLATOR_TYPES.map(
                                      ({ labelKey, value }) => ({
                                        label: t(labelKey),
                                        value,
                                      })
                                    )}
                                    onChange={(v) =>
                                      updateCue(key, { type: v })
                                    }
                                  />
                                  <SettingSliderRow
                                    title={t('settings.duration')}
                                    value={Math.round(cue.durationSec * 1000)}
                                    units={t('common:unit.millisecond')}
                                    min={20}
                                    max={500}
                                    step={10}
                                    onChange={(v) =>
                                      updateCue(key, { durationSec: v / 1000 })
                                    }
                                  />
                                  <SettingSliderRow
                                    title={t('settings.level')}
                                    value={Math.round(cue.peak * 100)}
                                    units="%"
                                    min={0}
                                    max={100}
                                    step={5}
                                    onChange={(v) =>
                                      updateCue(key, { peak: v / 100 })
                                    }
                                  />
                                </div>
                              </fieldset>
                            );
                          })}

                          <div className="flex items-center gap-3 border-t border-slate-700/50 pt-2">
                            <SettingActionButton
                              label={t('settings.testSound.label')}
                              title={t('settings.testSound.title')}
                              description={t('settings.testSound.description')}
                              onClick={playTestCues}
                            />
                            <button
                              type="button"
                              onClick={() =>
                                handleConfigChange({
                                  sound: DEFAULT_LAP_TRACE_SOUND,
                                })
                              }
                              className="text-xs text-slate-400 hover:text-white transition-colors cursor-pointer flex-none"
                            >
                              {t('settings.restoreDefaultSound')}
                            </button>
                          </div>
                        </>
                      );
                    })()}
                </SettingsSection>
              )}

              {activeTab === 'styling' && (
                <>
                  <SettingsSection
                    title={t('common:settingsPage.styling')}
                    scaleWidgetId={widgetId}
                  >
                    <SettingProp path="strokeWidth" />

                    <SettingSliderRow
                      title={t('settings.referenceOpacity.title')}
                      description={t('settings.referenceOpacity.description')}
                      value={Math.round(
                        (settings.config.ghostOpacity ?? 1) * 100
                      )}
                      units="%"
                      min={10}
                      max={100}
                      step={5}
                      onChange={(v) =>
                        handleConfigChange({ ghostOpacity: v / 100 })
                      }
                    />

                    <SettingSliderRow
                      title={t('settings.driverInputOpacity.title')}
                      description={t('settings.driverInputOpacity.description')}
                      value={Math.round(
                        (settings.config.driverOpacity ?? 1) * 100
                      )}
                      units="%"
                      min={10}
                      max={100}
                      step={5}
                      onChange={(v) =>
                        handleConfigChange({ driverOpacity: v / 100 })
                      }
                    />

                    <SettingSliderRow
                      title={t('common:settingsPage.backgroundOpacity')}
                      description={t(
                        'common:settingsPage.backgroundOpacity.description'
                      )}
                      value={Math.round(
                        settings.config.background.opacity * 100
                      )}
                      units="%"
                      min={0}
                      max={100}
                      step={5}
                      onChange={(v) =>
                        handleConfigChange({ background: { opacity: v / 100 } })
                      }
                    />

                    <div className="space-y-2 border-t border-slate-700/50 pt-3">
                      <div className="flex items-center justify-between">
                        <span className="text-md font-semibold text-slate-300">
                          {t('settings.plotColors.title')}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            handleConfigChange({
                              colors: DEFAULT_LAP_TRACE_COLORS,
                              carLineColor: '#ffffff',
                            })
                          }
                          className="text-xs text-slate-400 hover:text-white transition-colors cursor-pointer"
                        >
                          {t('settings.restoreDefaults')}
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                        {COLOR_FIELDS.map((field) => {
                          if (field.kind === 'carLine') {
                            return (
                              <ColorField
                                key="carLine"
                                label={t(field.labelKey)}
                                value={
                                  settings.config.carLineColor ?? '#ffffff'
                                }
                                onChange={(v) =>
                                  handleConfigChange({ carLineColor: v })
                                }
                              />
                            );
                          }
                          const current =
                            settings.config.colors ?? DEFAULT_LAP_TRACE_COLORS;
                          return (
                            <ColorField
                              key={field.key}
                              label={t(field.labelKey)}
                              value={current[field.key]}
                              onChange={(v) =>
                                handleConfigChange({
                                  colors: { ...current, [field.key]: v },
                                })
                              }
                            />
                          );
                        })}
                      </div>
                    </div>

                    {barsInLayout && (
                      <div className="space-y-2 border-t border-slate-700/50 pt-3">
                        <div className="flex items-center justify-between">
                          <span className="text-md font-semibold text-slate-300">
                            {t('settings.countdownColors.title')}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              handleConfigChange({
                                colors: {
                                  ...(settings.config.colors ??
                                    DEFAULT_LAP_TRACE_COLORS),
                                  brakeCueGreen:
                                    DEFAULT_LAP_TRACE_COLORS.brakeCueGreen,
                                  brakeCueAmber:
                                    DEFAULT_LAP_TRACE_COLORS.brakeCueAmber,
                                  brakeCueOrange:
                                    DEFAULT_LAP_TRACE_COLORS.brakeCueOrange,
                                  brakeCueRed:
                                    DEFAULT_LAP_TRACE_COLORS.brakeCueRed,
                                },
                              })
                            }
                            className="text-xs text-slate-400 hover:text-white transition-colors cursor-pointer"
                          >
                            {t('settings.restoreDefaults')}
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                          {(() => {
                            const cueColors =
                              settings.config.colors ??
                              DEFAULT_LAP_TRACE_COLORS;
                            return (
                              <>
                                <ColorField
                                  label={t('settings.countdownColor.armed')}
                                  value={cueColors.brakeCueGreen}
                                  onChange={(v) =>
                                    handleConfigChange({
                                      colors: {
                                        ...cueColors,
                                        brakeCueGreen: v,
                                      },
                                    })
                                  }
                                />
                                <ColorField
                                  label={t(
                                    'settings.countdownColor.twoSeconds'
                                  )}
                                  value={cueColors.brakeCueAmber}
                                  onChange={(v) =>
                                    handleConfigChange({
                                      colors: {
                                        ...cueColors,
                                        brakeCueAmber: v,
                                      },
                                    })
                                  }
                                />
                                <ColorField
                                  label={t('settings.countdownColor.oneSecond')}
                                  value={cueColors.brakeCueOrange}
                                  onChange={(v) =>
                                    handleConfigChange({
                                      colors: {
                                        ...cueColors,
                                        brakeCueOrange: v,
                                      },
                                    })
                                  }
                                />
                                <ColorField
                                  label={t(
                                    'settings.countdownColor.brakePoint'
                                  )}
                                  value={cueColors.brakeCueRed}
                                  onChange={(v) =>
                                    handleConfigChange({
                                      colors: {
                                        ...cueColors,
                                        brakeCueRed: v,
                                      },
                                    })
                                  }
                                />
                              </>
                            );
                          })()}
                        </div>
                      </div>
                    )}

                    {cornersInLayout && (
                      <>
                        <SettingProp path="lastCornerFontSize" />

                        <SettingProp path="lastCornerLatestScale" />
                      </>
                    )}
                  </SettingsSection>
                </>
              )}

              {activeTab === 'visibility' && (
                <SettingsSection
                  title={t('common:settingsPage.sessionVisibility')}
                >
                  <SessionVisibility
                    sessionVisibility={settings.config.sessionVisibility}
                    handleConfigChange={handleConfigChange}
                  />

                  <SettingDivider />

                  <SettingProp path="showOnlyWhenOnTrack" />
                </SettingsSection>
              )}

              {activeTab === 'help' && <LapTraceHelp />}
            </div>
          </div>
        </SettingProps>
      )}
    </BaseSettingsSection>
  );
};
