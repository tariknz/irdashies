import { ManufacturerLogoStyleRow } from '../components/ManufacturerLogoStyleRow';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { BroadcastModuleDescription } from './BroadcastModuleDescription';
import { changeMarker } from '../components/ChangedMark';
import { SettingsSection } from '../components/SettingSection';
import { SettingSliderRow } from '../components/SettingSliderRow';
import { SettingButtonGroupRow } from '../components/SettingButtonGroupRow';
import { useT } from '@irdashies/i18n';
import { useDashboard } from '@irdashies/context';
import { getWidgetDefaultConfig } from '@irdashies/types';
import type {
  BroadcastPodiumStyle,
  BroadcastPodiumWidgetSettings,
} from '@irdashies/types';

const SETTING_ID = 'broadcastpodium';

const defaultConfig = getWidgetDefaultConfig('broadcastpodium');

const STYLE_OPTIONS: { labelKey: string; value: BroadcastPodiumStyle }[] = [
  { labelKey: 'settings.style.steps', value: 'steps' },
  { labelKey: 'settings.style.trophies', value: 'trophy' },
];

export const BroadcastPodiumSettings = ({ obsUrl }: { obsUrl?: string }) => {
  const t = useT('widgets/broadcastpodium');
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === SETTING_ID
  ) as BroadcastPodiumWidgetSettings | undefined;

  const settings: BroadcastPodiumWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config: { ...defaultConfig, ...savedSettings?.config },
  };

  if (!currentDashboard) {
    return <>{t('common:action.loading')}</>;
  }

  return (
    <BaseSettingsSection
      disableInternalScroll
      title={t('settings.page.title')}
      description={
        <BroadcastModuleDescription obsUrl={obsUrl}>
          {t('settings.page.description')}
        </BroadcastModuleDescription>
      }
      settings={settings}
      widgetId={SETTING_ID}
    >
      {(handleConfigChange) => {
        const mark = changeMarker(
          settings.config,
          defaultConfig,
          handleConfigChange
        );
        return (
          <SettingsSection
            title={t('common:settingsPage.widgetOptions')}
            scaleWidgetId={SETTING_ID}
          >
            {mark(
              ['manufacturerLogoStyle'],
              <ManufacturerLogoStyleRow
                value={settings.config.manufacturerLogoStyle}
                onChange={(manufacturerLogoStyle) =>
                  handleConfigChange({ manufacturerLogoStyle })
                }
              />
            )}
            {mark(
              ['style'],
              <SettingButtonGroupRow<BroadcastPodiumStyle>
                title={t('settings.style.title')}
                description={t('settings.style.description')}
                value={settings.config.style}
                options={STYLE_OPTIONS.map(({ labelKey, value }) => ({
                  label: t(labelKey),
                  value,
                }))}
                onChange={(v) => handleConfigChange({ style: v })}
              />
            )}
            {mark(
              ['background'],
              <SettingSliderRow
                title={t('common:settingsPage.backgroundOpacity')}
                value={settings.config.background.opacity}
                units="%"
                min={0}
                max={100}
                step={1}
                onChange={(v) =>
                  handleConfigChange({ background: { opacity: v } })
                }
              />
            )}
          </SettingsSection>
        );
      }}
    </BaseSettingsSection>
  );
};
