import { useStoredTab } from '../hooks/useStoredTab';
import { useId } from 'react';
import { TwitchLogoIcon, YoutubeLogoIcon } from '@phosphor-icons/react';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import type { StreamChatWidgetSettings } from '@irdashies/types';
import {
  getWidgetDefaultConfig,
  TWITCH_CHANNEL_PATTERN,
  YOUTUBE_HANDLE_PATTERN,
} from '@irdashies/types';
import { useT } from '@irdashies/i18n';
import { useDashboard } from '@irdashies/context';
import { SettingsSection } from '../components/SettingSection';
import { SettingProps, settingPropFor } from '../components/SettingProp';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';

const SETTING_ID = 'streamchat';
const SettingProp = settingPropFor(SETTING_ID);

const defaultConfig = getWidgetDefaultConfig('streamchat');

const TAB_STORAGE_KEY = 'streamChatTab';
const TABS = ['display', 'twitch', 'youtube'] as const;

interface ChannelFieldProps {
  label: string;
  value: string;
  placeholder: string;
  description: string;
  error?: string;
  onChange: (value: string) => void;
}

const ChannelField = ({
  label,
  value,
  placeholder,
  description,
  error,
  onChange,
}: ChannelFieldProps) => {
  const id = useId();
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="text-sm text-slate-300">
        {label}
      </label>
      <input
        id={id}
        aria-describedby={`${id}-help`}
        aria-invalid={!!error}
        type="text"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value.trim())}
        className="settings-field w-full"
      />
      {error ? (
        <p id={`${id}-help`} role="alert" className="text-sm text-red-300">
          {error}
        </p>
      ) : (
        <p id={`${id}-help`} className="text-sm text-slate-400">
          {description}
        </p>
      )}
    </div>
  );
};

export const StreamChatSettings = ({
  widgetId = SETTING_ID,
}: {
  widgetId?: string;
}) => {
  const t = useT('widgets/streamchat');
  const { currentDashboard } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === widgetId
  ) as StreamChatWidgetSettings | undefined;
  const settings: StreamChatWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config: {
      ...defaultConfig,
      ...(savedSettings?.config as Partial<StreamChatWidgetSettings['config']>),
    },
  };
  const [activeTab, setActiveTab] = useStoredTab(TAB_STORAGE_KEY, TABS);

  if (!currentDashboard) {
    return <>{t('common:action.loading')}</>;
  }

  const twitchChannel = settings.config.twitch?.channel ?? '';
  const youtubeChannel = settings.config.youtube?.channel ?? '';

  return (
    <BaseSettingsSection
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
                id="display"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
              >
                {t('common:settingsPage.tab.display')}
              </TabButton>
              <TabButton
                id="twitch"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
                icon={
                  <TwitchLogoIcon size={18} weight="fill" color="#a970ff" />
                }
              >
                Twitch
              </TabButton>
              <TabButton
                id="youtube"
                activeTab={activeTab}
                setActiveTab={setActiveTab}
                icon={
                  <YoutubeLogoIcon size={18} weight="fill" color="#ff0000" />
                }
              >
                YouTube
              </TabButton>
            </SettingsTabBar>

            {activeTab === 'display' && (
              <div className="space-y-5">
                <SettingsSection title={t('common:settingsPage.display')}>
                  <SettingProp path="display.background.opacity" />
                  <SettingProp path="display.fontSize" />
                  <SettingProp path="display.showPlatformIcons" />
                </SettingsSection>

                <SettingsSection title={t('settings.messageVisibility')}>
                  <SettingProp path="display.autoHide.enabled" />
                  {(settings.config.display?.autoHide?.enabled ?? false) && (
                    <SettingProp path="display.autoHide.intervalSeconds" />
                  )}
                </SettingsSection>
              </div>
            )}

            {activeTab === 'twitch' && (
              <SettingsSection title="Twitch">
                <ChannelField
                  label={t('settings.twitchChannel.label')}
                  value={twitchChannel}
                  placeholder={t('settings.twitchChannel.placeholder')}
                  description={t('settings.twitchChannel.description')}
                  error={
                    twitchChannel && !TWITCH_CHANNEL_PATTERN.test(twitchChannel)
                      ? t('settings.twitchChannel.error')
                      : undefined
                  }
                  onChange={(channel) =>
                    handleConfigChange({
                      twitch: { ...settings.config.twitch, channel },
                    })
                  }
                />
              </SettingsSection>
            )}

            {activeTab === 'youtube' && (
              <SettingsSection title="YouTube">
                <ChannelField
                  label={t('settings.youTubeChannel.label')}
                  value={youtubeChannel}
                  placeholder={t('settings.youTubeChannel.placeholder')}
                  description={t('settings.youTubeChannel.description')}
                  error={
                    youtubeChannel &&
                    !YOUTUBE_HANDLE_PATTERN.test(youtubeChannel)
                      ? t('settings.youTubeChannel.error')
                      : undefined
                  }
                  onChange={(channel) =>
                    handleConfigChange({
                      youtube: { ...settings.config.youtube, channel },
                    })
                  }
                />
              </SettingsSection>
            )}
          </div>
        </SettingProps>
      )}
    </BaseSettingsSection>
  );
};
