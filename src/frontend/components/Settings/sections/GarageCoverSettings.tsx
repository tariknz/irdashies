import { SettingsSection } from '../components/SettingSection';
import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { Trans } from 'react-i18next';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { useT } from '@irdashies/i18n';
import { useDashboard } from '@irdashies/context';
import {
  GarageCoverWidgetSettings,
  getWidgetDefaultConfig,
} from '@irdashies/types';
import { DashboardBridge } from '@irdashies/types';
import { instanceStorageKey } from '../instanceStorageKey';

const SETTING_ID = 'garagecover';
const LOCALSTORAGE_KEY = 'garagecover-image';

const defaultConfig = getWidgetDefaultConfig('garagecover');

export const GarageCoverSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const storageKey = instanceStorageKey(LOCALSTORAGE_KEY, widgetId, SETTING_ID);
  const t = useT('widgets/garagecover');
  const { currentDashboard, currentProfile, bridge } = useDashboard();
  const savedWidget = currentDashboard?.widgets.find((w) => w.id === widgetId);
  const settings: GarageCoverWidgetSettings = {
    enabled: savedWidget?.enabled ?? false,
    config:
      (savedWidget?.config as
        GarageCoverWidgetSettings['config'] | undefined) ?? defaultConfig,
  };
  const [serverPort, setServerPort] = useState<number>(3000);
  const [preview, setPreview] = useState<{
    imageFilename: string;
    profileId?: string;
    url: string | null;
  }>();
  const [browserPreview, setBrowserPreview] = useState(() =>
    localStorage.getItem(storageKey)
  );
  const uploadVersion = useRef(0);
  const profileId = currentProfile?.id;
  const { imageFilename } = settings.config;
  const desktopBridge = (
    window as unknown as { dashboardBridge?: DashboardBridge }
  ).dashboardBridge;
  const useBrowserImage =
    !desktopBridge?.getGarageCoverImageAsDataUrl ||
    imageFilename === 'browser-mode';
  const previewUrl = !imageFilename
    ? null
    : useBrowserImage
      ? browserPreview
      : preview?.imageFilename === imageFilename &&
          preview.profileId === profileId
        ? preview.url
        : null;

  useEffect(() => {
    if (bridge?.getComponentServerPort) {
      bridge.getComponentServerPort().then(setServerPort);
    }
  }, [bridge]);

  useEffect(() => {
    if (!imageFilename || useBrowserImage || !desktopBridge) return;
    let cancelled = false;
    desktopBridge
      .getGarageCoverImageAsDataUrl(imageFilename)
      .catch(() => localStorage.getItem(storageKey))
      .then((url) => {
        if (!cancelled) setPreview({ imageFilename, profileId, url });
      });
    return () => {
      cancelled = true;
    };
  }, [desktopBridge, imageFilename, profileId, storageKey, useBrowserImage]);

  useLayoutEffect(
    () => () => {
      uploadVersion.current += 1;
    },
    [imageFilename, profileId]
  );

  const processImageFile = (
    file: File,
    updateImageFilename: (filename: string) => void
  ) => {
    if (!file.type.startsWith('image/')) return;
    const version = ++uploadVersion.current;
    const reader = new FileReader();
    reader.onload = async () => {
      const imageData = reader.result;
      if (version !== uploadVersion.current || typeof imageData !== 'string') {
        return;
      }
      let filename: string | undefined;
      if (bridge.saveGarageCoverImage) {
        try {
          const imageBuffer = Uint8Array.from(
            atob(imageData.split(',')[1]),
            (character) => character.charCodeAt(0)
          );
          const filePath = await bridge.saveGarageCoverImage(imageBuffer);
          filename = filePath.split(/[\\/]/).pop();
        } catch {
          filename = undefined;
        }
      }
      if (version !== uploadVersion.current) return;
      if (!filename) {
        localStorage.setItem(storageKey, imageData);
        setBrowserPreview(imageData);
      }
      updateImageFilename(filename || 'browser-mode');
    };
    reader.readAsDataURL(file);
  };

  if (!currentDashboard) {
    return <>{t('common:action.loading')}</>;
  }

  const browserSourceUrl = `http://localhost:${serverPort}/dashboard`;

  return (
    <BaseSettingsSection
      title={t('settings.page.title')}
      description={t('settings.page.description')}
      settings={settings}
      widgetId={widgetId}
    >
      {(handleConfigChange) => {
        const selectImage = (file: File | undefined) => {
          if (file)
            processImageFile(file, (filename) => {
              handleConfigChange({ imageFilename: filename });
            });
        };

        return (
          <div className="space-y-4">
            <div className="bg-slate-800/40 border border-slate-700 rounded-md p-4 space-y-2">
              <p className="text-sm text-slate-300">
                <Trans
                  t={t}
                  i18nKey="settings.note"
                  components={{ 1: <strong /> }}
                />
              </p>
              <p className="text-sm text-slate-300">
                <strong>{t('settings.browserSourceUrl')}</strong>{' '}
                <code className="bg-slate-800 px-2 py-1 rounded">
                  {browserSourceUrl}
                </code>
              </p>
            </div>

            <SettingsSection
              title={t('common:settingsPage.display')}
              scaleWidgetId={widgetId}
            >
              <div className="space-y-2">
                <div className="text-slate-300">
                  {t('settings.image.title')}
                </div>
                <div
                  onDrop={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    selectImage(event.dataTransfer.files[0]);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  className="w-full border-2 border-dashed border-settings-boundary rounded-lg p-6 text-center cursor-pointer hover:border-slate-500 focus-within:outline-2 focus-within:outline-accent-300 transition-colors"
                >
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(event) => selectImage(event.target.files?.[0])}
                    aria-label={t('settings.image.ariaLabel')}
                    className="sr-only"
                    id="garage-image-input"
                  />
                  <label
                    htmlFor="garage-image-input"
                    className="block cursor-pointer"
                  >
                    {previewUrl ? (
                      <div className="text-slate-300">
                        <img
                          src={previewUrl}
                          alt={t('settings.image.preview.alt')}
                          className="max-h-32 mx-auto mb-2 rounded"
                        />
                        <p className="text-sm">{t('settings.image.replace')}</p>
                      </div>
                    ) : (
                      <div className="text-slate-400">
                        <p className="mb-1">
                          {t('common:settingsPage.dragImageHere')}
                        </p>
                        <p className="text-sm">{t('settings.image.select')}</p>
                      </div>
                    )}
                  </label>
                </div>
                {settings.config.imageFilename && (
                  <button
                    onClick={() => {
                      uploadVersion.current += 1;
                      localStorage.removeItem(storageKey);
                      setBrowserPreview(null);
                      handleConfigChange({ imageFilename: '' });
                    }}
                    className="settings-button-danger"
                  >
                    {t('settings.image.remove')}
                  </button>
                )}
              </div>
            </SettingsSection>
          </div>
        );
      }}
    </BaseSettingsSection>
  );
};
