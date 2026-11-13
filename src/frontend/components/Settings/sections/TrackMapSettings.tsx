import { useStoredTab } from '../hooks/useStoredTab';
import { useState, useEffect, useRef } from 'react';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import {
  TrackMapWidgetSettings,
  getWidgetDefaultConfig,
  DashboardBridge,
} from '@irdashies/types';
import type { SectorDeltaConfig } from '@irdashies/types';
import { useDashboard } from '@irdashies/context';
import { getSectorDeltaThresholdPercentages } from '@irdashies/domain/sectors/sectorColorUtils';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { SessionVisibility } from '../components/SessionVisibility';
import { SettingsSection } from '../components/SettingSection';
import { SettingToggleRow } from '../components/SettingToggleRow';
import { SettingButtonGroupRow } from '../components/SettingButtonGroupRow';
import { SettingDivider } from '../components/SettingDivider';
import {
  dataUrlToBuffer,
  prepareIconForUpload,
} from '../../TrackMap/playerIconUpload';
import { SettingProps, settingPropFor } from '../components/SettingProp';
import { instanceStorageKey } from '../instanceStorageKey';
import { useT } from '@irdashies/i18n';

const SUPPORTED_IMAGE_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/svg+xml',
];

const SETTING_ID = 'map';
const SettingProp = settingPropFor(SETTING_ID);
const LOCALSTORAGE_KEY = 'trackmap-player-icon';

const defaultConfig = getWidgetDefaultConfig('map');

export const TrackMapSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/map');
  const storageKey = instanceStorageKey(LOCALSTORAGE_KEY, widgetId, SETTING_ID);
  const { currentDashboard, bridge } = useDashboard();

  const sectorDeltaThresholds = (
    currentDashboard?.widgets.find((w) => w.id === 'sectordelta')?.config as
      SectorDeltaConfig | undefined
  )?.thresholds;
  const { green: greenPct, yellow: yellowPct } =
    getSectorDeltaThresholdPercentages(sectorDeltaThresholds);

  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as TrackMapWidgetSettings | undefined;
  const settings: TrackMapWidgetSettings = {
    enabled:
      currentDashboard?.widgets.find((w) => w.id === widgetId)?.enabled ??
      false,
    config:
      (savedSettings?.config as TrackMapWidgetSettings['config']) ??
      defaultConfig,
  };

  const [imageError, setImageError] = useState<string | null>(null);
  const [showRemoveConfirm, setShowRemoveConfirm] = useState(false);
  const [browserPreviewUrl, setBrowserPreviewUrl] = useState<string | null>(
    () => localStorage.getItem(storageKey)
  );
  const configChangeHandlerRef = useRef<
    ((newConfig: Partial<TrackMapWidgetSettings['config']>) => void) | null
  >(null);

  const [activeTab, setActiveTab] = useStoredTab('trackMapTab', [
    'track',
    'drivers',
    'styling',
    'visibility',
  ]);

  const imageFilename = settings.config.playerIcon?.fileName ?? '';

  const dashboardBridge = (
    window as unknown as { dashboardBridge?: DashboardBridge }
  ).dashboardBridge;
  const hasBridge =
    !!dashboardBridge && 'getPlayerIconImageAsDataUrl' in dashboardBridge;
  const useBrowserMode = imageFilename === 'browser-mode' || !hasBridge;

  // Keyed by filename so that, between an imageFilename change and the new
  // bridge result arriving, we don't briefly show the previous icon.
  const [bridgePreview, setBridgePreview] = useState<{
    filename: string;
    url: string | null;
  } | null>(null);

  const previewUrl = !imageFilename
    ? null
    : useBrowserMode
      ? browserPreviewUrl
      : bridgePreview?.filename === imageFilename
        ? bridgePreview.url
        : null;

  useEffect(() => {
    if (!imageFilename || useBrowserMode || !dashboardBridge) return;

    let cancelled = false;
    dashboardBridge
      .getPlayerIconImageAsDataUrl(imageFilename)
      .then((url: string | null) => {
        if (!cancelled) setBridgePreview({ filename: imageFilename, url });
      })
      .catch(() => {
        if (!cancelled)
          setBridgePreview({
            filename: imageFilename,
            url: localStorage.getItem(storageKey),
          });
      });
    return () => {
      cancelled = true;
    };
  }, [imageFilename, useBrowserMode, dashboardBridge, storageKey]);

  if (!currentDashboard) {
    return <>{t('common:action.loading')}</>;
  }

  return (
    <BaseSettingsSection
      title={t('settings.page.title')}
      description={t('settings.page.description')}
      settings={settings}
      widgetId={widgetId}
    >
      {(handleConfigChange) => {
        configChangeHandlerRef.current = handleConfigChange;

        const handleIconFile = (file: File) => {
          if (!SUPPORTED_IMAGE_TYPES.includes(file.type)) {
            setImageError(t('settings.playerIcon.unsupportedFormat'));
            return;
          }
          setImageError(null);
          const reader = new FileReader();
          reader.onload = async (e) => {
            const originalDataUrl = e.target?.result as string;
            let buffer: Uint8Array;
            let storedDataUrl: string;
            try {
              const prepared = await prepareIconForUpload(
                file,
                originalDataUrl
              );
              buffer = prepared.buffer;
              storedDataUrl = prepared.dataUrl;
            } catch {
              buffer = dataUrlToBuffer(originalDataUrl);
              storedDataUrl = originalDataUrl;
            }

            const fallbackToLocalStorage = () => {
              localStorage.setItem(storageKey, storedDataUrl);
              setBrowserPreviewUrl(storedDataUrl);
              configChangeHandlerRef.current?.({
                playerIcon: {
                  enabled: settings.config.playerIcon?.enabled ?? false,
                  fileName: 'browser-mode',
                },
              });
            };

            if ('savePlayerIconImage' in bridge) {
              (
                bridge.savePlayerIconImage as (
                  buf: Uint8Array
                ) => Promise<string>
              )(buffer)
                .then((filePath) => {
                  // Empty filePath signals failure (e.g. ws timeout in browser
                  // mode). Treat it the same as a thrown error so we don't
                  // clear the fileName and lose the user's selection.
                  if (!filePath) {
                    fallbackToLocalStorage();
                    return;
                  }
                  const fileName = filePath.split(/[\\/]/).pop() || '';
                  configChangeHandlerRef.current?.({
                    playerIcon: {
                      enabled: settings.config.playerIcon?.enabled ?? false,
                      fileName,
                    },
                  });
                })
                .catch(fallbackToLocalStorage);
            } else {
              fallbackToLocalStorage();
            }
          };
          reader.readAsDataURL(file);
        };

        return (
          <SettingProps
            widget={SETTING_ID}
            config={settings.config}
            onChange={handleConfigChange}
          >
            <div className="space-y-4">
              <SettingsTabBar>
                <TabButton
                  id="track"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  {t('common:settingsPage.tab.track')}
                </TabButton>
                <TabButton
                  id="drivers"
                  activeTab={activeTab}
                  setActiveTab={setActiveTab}
                >
                  {t('common:settingsPage.tab.drivers')}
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
              </SettingsTabBar>

              <div>
                {activeTab === 'track' && (
                  <SettingsSection
                    title={t('common:settingsPage.trackSettings')}
                  >
                    <SettingProp path="trackLineWidth" />

                    <SettingProp path="trackOutlineWidth" />

                    <SettingProp path="invertTrackColors" />

                    <SettingProp path="showPitRoad" />

                    <SettingDivider />

                    <SettingToggleRow
                      title={t('settings.sectorColors.title')}
                      description={t('settings.sectorColors.description', {
                        green: greenPct,
                        yellow: yellowPct,
                      })}
                      enabled={settings.config.sectorColoring?.enabled ?? false}
                      onToggle={(newValue) =>
                        handleConfigChange({
                          sectorColoring: {
                            enabled: newValue,
                          },
                        })
                      }
                    />

                    <SettingDivider />

                    <SettingToggleRow
                      title={t('settings.enableTurnLabels.title')}
                      description={t('settings.enableTurnLabels.description')}
                      enabled={settings.config.turnLabels?.enabled ?? false}
                      onToggle={(newValue) =>
                        handleConfigChange({
                          turnLabels: {
                            ...(settings.config.turnLabels ?? {}),
                            enabled: newValue,
                          },
                        })
                      }
                    />

                    {settings.config.turnLabels?.enabled && (
                      <SettingsSection>
                        <SettingProp path="turnLabels.labelType" />

                        <SettingProp path="turnLabels.highContrast" />

                        <SettingProp path="turnLabels.labelFontSize" />
                      </SettingsSection>
                    )}

                    <SettingDivider />

                    <SettingToggleRow
                      title="Pit Exit Estimate"
                      description="Show where you would rejoin, and the likely range, if you pitted now. Learns from every stop it sees, so it improves over a race and between races."
                      enabled={
                        settings.config.pitExitEstimate?.enabled ?? false
                      }
                      onToggle={(newValue) =>
                        handleConfigChange({
                          pitExitEstimate: {
                            showWhen:
                              settings.config.pitExitEstimate?.showWhen ??
                              'always',
                            enabled: newValue,
                          },
                        })
                      }
                    />

                    {settings.config.pitExitEstimate?.enabled && (
                      <SettingsSection>
                        <SettingProp path="pitExitEstimate.showWhen" />
                      </SettingsSection>
                    )}
                  </SettingsSection>
                )}

                {activeTab === 'drivers' && (
                  <SettingsSection
                    title={t('common:settingsPage.driverCircles')}
                  >
                    <SettingToggleRow
                      title={t('settings.useCustomIconPlayer.title')}
                      description={t(
                        'settings.useCustomIconPlayer.description'
                      )}
                      enabled={settings.config.playerIcon?.enabled ?? false}
                      onToggle={(newValue) => {
                        handleConfigChange({
                          playerIcon: {
                            enabled: newValue,
                            fileName:
                              settings.config.playerIcon?.fileName ?? '',
                          },
                        });
                        setShowRemoveConfirm(false);
                        setImageError(null);
                      }}
                    />

                    {(settings.config.playerIcon?.enabled ?? false) && (
                      <div className="ml-4 space-y-2">
                        <div
                          onDrop={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const file = e.dataTransfer.files?.[0];
                            if (file) handleIconFile(file);
                          }}
                          onDragOver={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          className="w-full border-2 border-dashed border-settings-boundary rounded-lg p-4 text-center cursor-pointer hover:border-slate-500 focus-within:outline-2 focus-within:outline-accent-300 transition-colors"
                        >
                          <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) handleIconFile(file);
                              e.target.value = '';
                            }}
                            className="sr-only"
                            aria-label={t(
                              'settings.playerIcon.image.ariaLabel'
                            )}
                            id="player-icon-input"
                          />
                          <label
                            htmlFor="player-icon-input"
                            className="block cursor-pointer"
                          >
                            {previewUrl ? (
                              <div className="flex items-center gap-3">
                                <img
                                  src={previewUrl}
                                  alt={t('settings.playerIcon.title')}
                                  className="w-10 h-10 rounded object-contain bg-slate-700"
                                />
                                <span className="text-sm text-slate-300">
                                  {t('settings.playerIcon.replace')}
                                </span>
                              </div>
                            ) : (
                              <div className="text-slate-400">
                                <p className="mb-1 text-sm">
                                  {t('common:settingsPage.dragImageHere')}
                                </p>
                                <p className="text-xs">
                                  {t('settings.playerIcon.selectHint')}
                                </p>
                              </div>
                            )}
                          </label>
                        </div>

                        {imageError && (
                          <p className="text-sm text-red-400">{imageError}</p>
                        )}

                        {settings.config.playerIcon?.fileName &&
                          (showRemoveConfirm ? (
                            <div className="flex items-center gap-2">
                              <span className="text-sm text-slate-300">
                                {t('settings.playerIcon.confirmRemove')}
                              </span>
                              <button
                                onClick={() => {
                                  localStorage.removeItem(storageKey);
                                  setBrowserPreviewUrl(null);
                                  handleConfigChange({
                                    playerIcon: {
                                      enabled:
                                        settings.config.playerIcon?.enabled ??
                                        false,
                                      fileName: '',
                                    },
                                  });
                                  setShowRemoveConfirm(false);
                                }}
                                className="settings-button-danger"
                              >
                                {t('settings.playerIcon.yesRemove')}
                              </button>
                              <button
                                onClick={() => setShowRemoveConfirm(false)}
                                className="settings-button"
                              >
                                {t('common:action.cancel')}
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => setShowRemoveConfirm(true)}
                              className="settings-button-danger"
                            >
                              {t('settings.playerIcon.remove')}
                            </button>
                          ))}
                      </div>
                    )}

                    <SettingDivider />

                    <SettingProp path="showCarNumbers" />

                    {settings.config.showCarNumbers && (
                      <SettingsSection>
                        <SettingButtonGroupRow<
                          'carNumber' | 'sessionPosition' | 'livePosition'
                        >
                          title={t('settings.displayMode.title')}
                          value={settings.config.displayMode ?? 'carNumber'}
                          options={[
                            {
                              label: t('common:settingsPage.carNumber'),
                              value: 'carNumber',
                            },
                            {
                              label: t('settings.displayMode.sessionPosition'),
                              value: 'sessionPosition',
                            },
                            {
                              label: t('settings.displayMode.livePosition'),
                              value: 'livePosition',
                            },
                          ]}
                          onChange={(v) =>
                            handleConfigChange({ displayMode: v })
                          }
                        />
                      </SettingsSection>
                    )}

                    <SettingProp path="showDriverStatus" />

                    <SettingProp path="driverCircleSize" />

                    <SettingProp path="playerCircleSize" />

                    <SettingProp path="trackmapFontSize" />

                    <SettingProp path="useHighlightColor" />

                    <SettingProp path="invertLeaderColor" />
                  </SettingsSection>
                )}

                {activeTab === 'styling' && (
                  <>
                    <SettingsSection
                      title={t('common:settingsPage.styling')}
                      scaleWidgetId={widgetId}
                    >
                      <h4 className="text-md font-medium text-slate-200">
                        {t('settings.minimalStyling')}
                      </h4>
                      <SettingProp path="styling.isMinimalTrack" />
                      <SettingProp path="styling.isMinimalCar" />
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
              </div>
            </div>
          </SettingProps>
        );
      }}
    </BaseSettingsSection>
  );
};
