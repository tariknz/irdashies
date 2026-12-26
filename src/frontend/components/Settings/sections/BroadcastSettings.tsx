import { ManufacturerLogoStyleRow } from '../components/ManufacturerLogoStyleRow';
import { validateImageDataUrl } from '@irdashies/utils/imageDataUrl';
import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { BroadcastModuleDescription } from './BroadcastModuleDescription';
import { changeMarker } from '../components/ChangedMark';
import { SettingsSection } from '../components/SettingSection';
import { SettingSliderRow } from '../components/SettingSliderRow';
import { SettingToggleRow } from '../components/SettingToggleRow';
import { SettingProps, settingPropFor } from '../components/SettingProp';
import { SessionVisibility } from '../components/SessionVisibility';
import { DriverNameOptions } from '../components/DisplayOrderOptions';
import { SettingButtonGroupRow } from '../components/SettingButtonGroupRow';
import { useT } from '@irdashies/i18n';
import { useDashboard } from '@irdashies/context';
import { getWidgetDefaultConfig } from '@irdashies/types';
import { SettingSelectRow } from '../components/SettingSelectRow';
import { TabButton } from '../components/TabButton';
import { SettingsTabBar } from '../components/SettingsTabBar';
import { useStoredTab } from '../hooks/useStoredTab';
import type {
  BroadcastConfig,
  BroadcastHeaderClock,
  BroadcastPage,
  BroadcastTheme,
  BroadcastWidgetSettings,
  NameFormat,
} from '@irdashies/types';

const SETTING_ID = 'broadcast';
const SettingProp = settingPropFor(SETTING_ID);

const defaultConfig = getWidgetDefaultConfig('broadcast');

/* eslint-disable architecture/translated-ui-text -- names of racing series */
const THEME_OPTIONS: { label: string; value: BroadcastTheme }[] = [
  { label: 'IMSA', value: 'imsa' },
  { label: 'WEC', value: 'wec' },
  { label: 'F1', value: 'f1' },
];
/* eslint-enable architecture/translated-ui-text */

const CLOCK_OPTIONS: { labelKey: string; value: BroadcastHeaderClock }[] = [
  { labelKey: 'common:settingsPage.session', value: 'session' },
  { labelKey: 'settings.headerClock.sessionAndTrack', value: 'session-track' },
  { labelKey: 'settings.headerClock.sessionAndLocal', value: 'session-local' },
  { labelKey: 'settings.headerClock.lapsAndTime', value: 'laps-time' },
];

const PAGE_MODE_OPTIONS: {
  labelKey: string;
  value: BroadcastConfig['pageMode'];
}[] = [
  { labelKey: 'settings.pages.rotate', value: 'rotate' },
  { labelKey: 'settings.pages.static', value: 'static' },
];

const PAGE_OPTIONS: {
  labelKey: string;
  value: BroadcastPage;
  descriptionKey: string;
}[] = [
  {
    labelKey: 'settings.page.names.label',
    value: 'names',
    descriptionKey: 'settings.page.names.description',
  },
  {
    labelKey: 'settings.page.intervals.label',
    value: 'gaps',
    descriptionKey: 'settings.page.intervals.description',
  },
  {
    labelKey: 'common:settingsPage.lastLap',
    value: 'lastLap',
    descriptionKey: 'settings.page.lastLap.description',
  },
  {
    labelKey: 'settings.page.bestLap.label',
    value: 'bestLap',
    descriptionKey: 'settings.page.bestLap.description',
  },
  {
    labelKey: 'settings.page.gained.label',
    value: 'gained',
    descriptionKey: 'settings.page.gained.description',
  },
  {
    labelKey: 'settings.page.lastPit.label',
    value: 'pits',
    descriptionKey: 'settings.page.lastPit.description',
  },
  {
    labelKey: 'settings.page.tyres.label',
    value: 'tyres',
    descriptionKey: 'settings.page.tyres.description',
  },
];

// ponytail: the logo lives inline in the dashboard config so it reaches the
// OBS page for free; the cap keeps config.json small. A file store comes in
// if people want large or many images.
const MAX_LOGO_BYTES = 300 * 1024;

type TowerTab = 'look' | 'options' | 'visibility';

const TABS: { id: TowerTab; labelKey: string }[] = [
  { id: 'look', labelKey: 'common:settingsPage.look' },
  { id: 'options', labelKey: 'common:settingsPage.tab.options' },
  { id: 'visibility', labelKey: 'common:settingsPage.tab.visibility' },
];

const TAB_IDS = TABS.map((tab) => tab.id);

const NAME_FORMATS: readonly NameFormat[] = [
  'name-surname',
  'n.-surname',
  'surname-n.',
  'surname',
];

export const BroadcastSettings = ({ obsUrl }: { obsUrl?: string }) => {
  const t = useT('widgets/broadcast');
  const { currentDashboard, currentProfile } = useDashboard();
  const savedSettings = currentDashboard?.widgets.find(
    (w) => w.id === SETTING_ID
  ) as BroadcastWidgetSettings | undefined;

  const settings: BroadcastWidgetSettings = {
    enabled: savedSettings?.enabled ?? false,
    config: {
      ...defaultConfig,
      ...savedSettings?.config,
      pages: { ...defaultConfig.pages, ...savedSettings?.config?.pages },
    },
  };
  const [logoErrorKey, setLogoErrorKey] = useState('');
  const logoReadVersion = useRef(0);
  useLayoutEffect(
    () => () => {
      logoReadVersion.current += 1;
    },
    [currentProfile?.id]
  );
  const [tab, setTab] = useStoredTab(`${SETTING_ID}Tab`, TAB_IDS);

  if (!currentDashboard) {
    return <>{t('common:action.loading')}</>;
  }

  const { config } = settings;
  const logoSrc = validateImageDataUrl(config.logo);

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
        const mark = changeMarker(config, defaultConfig, handleConfigChange);
        const markFade = changeMarker(
          config.translucent,
          defaultConfig.translucent,
          (c) =>
            handleConfigChange({ translucent: { ...config.translucent, ...c } })
        );
        const markPages = changeMarker(config.pages, defaultConfig.pages, (c) =>
          handleConfigChange({ pages: { ...config.pages, ...c } })
        );
        return (
          <div className="space-y-4">
            <SettingsTabBar>
              {TABS.map(({ id, labelKey }) => (
                <TabButton
                  key={id}
                  id={id}
                  activeTab={tab}
                  setActiveTab={setTab}
                >
                  {t(labelKey)}
                </TabButton>
              ))}
            </SettingsTabBar>

            {tab === 'look' && (
              <SettingsSection
                title={t('common:settingsPage.look')}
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
                  ['theme'],
                  <SettingButtonGroupRow<BroadcastTheme>
                    title={t('settings.theme')}
                    value={config.theme}
                    options={THEME_OPTIONS}
                    onChange={(v) => handleConfigChange({ theme: v })}
                  />
                )}
                {mark(
                  ['logo'],
                  <div className="space-y-2 py-2">
                    <div className="text-sm text-slate-300">
                      {t('settings.seriesLogo')}
                    </div>
                    <p className="text-sm text-slate-500">
                      {t('settings.seriesLogo.description')}
                    </p>
                    <div className="flex flex-wrap items-center gap-3">
                      {logoSrc && (
                        <img
                          src={logoSrc}
                          alt=""
                          className="max-h-10 rounded bg-slate-900 p-1"
                        />
                      )}
                      <input
                        type="file"
                        aria-label={t('settings.seriesLogo.image.ariaLabel')}
                        accept="image/*"
                        className="min-h-9 min-w-0 max-w-full text-sm text-slate-300 file:mr-3 file:min-h-9 file:rounded-md file:border file:border-settings-boundary file:bg-settings-control file:px-3 file:text-sm file:text-slate-200 hover:file:bg-settings-hover"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          const version = ++logoReadVersion.current;
                          if (!file.type.startsWith('image/')) {
                            return setLogoErrorKey(
                              'settings.seriesLogo.pickImage'
                            );
                          }
                          if (file.size > MAX_LOGO_BYTES) {
                            return setLogoErrorKey(
                              'settings.seriesLogo.tooLarge'
                            );
                          }
                          setLogoErrorKey('');
                          const reader = new FileReader();
                          reader.onload = () => {
                            if (version !== logoReadVersion.current) return;
                            const logo = validateImageDataUrl(reader.result);
                            if (!logo)
                              return setLogoErrorKey(
                                'settings.seriesLogo.unsupported'
                              );
                            handleConfigChange({ logo });
                          };
                          reader.readAsDataURL(file);
                        }}
                      />
                      {config.logo && (
                        <button
                          type="button"
                          onClick={() => {
                            logoReadVersion.current += 1;
                            handleConfigChange({ logo: '' });
                          }}
                          className="settings-button"
                        >
                          {t('common:action.remove')}
                        </button>
                      )}
                    </div>
                    {logoErrorKey && (
                      <p className="text-sm text-red-400">{t(logoErrorKey)}</p>
                    )}
                  </div>
                )}
              </SettingsSection>
            )}

            {tab === 'options' && (
              <SettingsSection title={t('common:settingsPage.options')}>
                {mark(
                  ['background'],
                  <SettingSliderRow
                    title={t('common:settingsPage.backgroundOpacity')}
                    value={config.background.opacity}
                    units="%"
                    min={0}
                    max={100}
                    step={1}
                    onChange={(v) =>
                      handleConfigChange({ background: { opacity: v } })
                    }
                  />
                )}
                {markFade(
                  ['enabled'],
                  <SettingToggleRow
                    title={t('common:settingsPage.translucent')}
                    description={t('settings.translucent.description')}
                    enabled={config.translucent.enabled}
                    onToggle={(v) =>
                      handleConfigChange({
                        translucent: { ...config.translucent, enabled: v },
                      })
                    }
                  />
                )}
                {config.translucent.enabled &&
                  markFade(
                    ['opacity'],
                    <SettingSliderRow
                      title={t('common:settingsPage.widgetOpacity')}
                      value={config.translucent.opacity}
                      units="%"
                      min={20}
                      max={100}
                      step={5}
                      onChange={(v) =>
                        handleConfigChange({
                          translucent: { ...config.translucent, opacity: v },
                        })
                      }
                    />
                  )}
                {mark(
                  ['driversPerClass'],
                  <SettingSliderRow
                    title={t('settings.driversPerClass')}
                    value={config.driversPerClass}
                    min={1}
                    max={30}
                    step={1}
                    onChange={(v) => handleConfigChange({ driversPerClass: v })}
                  />
                )}
                {mark(
                  ['headerClock'],
                  <SettingSelectRow<BroadcastHeaderClock>
                    title={t('settings.headerClock.title')}
                    description={t('settings.headerClock.description')}
                    value={config.headerClock}
                    options={CLOCK_OPTIONS.map(({ labelKey, value }) => ({
                      label: t(labelKey),
                      value,
                    }))}
                    onChange={(v) => handleConfigChange({ headerClock: v })}
                  />
                )}
                {mark(
                  ['pageMode'],
                  <SettingButtonGroupRow<BroadcastConfig['pageMode']>
                    title={t('settings.pages.title')}
                    description={t('settings.pages.description')}
                    value={config.pageMode}
                    options={PAGE_MODE_OPTIONS.map(({ labelKey, value }) => ({
                      label: t(labelKey),
                      value,
                    }))}
                    onChange={(v) => handleConfigChange({ pageMode: v })}
                  />
                )}
                {config.pageMode === 'static' ? (
                  mark(
                    ['staticPage'],
                    <SettingSelectRow<BroadcastPage>
                      title={t('settings.staticPage.title')}
                      description={t('settings.staticPage.description')}
                      value={config.staticPage}
                      options={PAGE_OPTIONS.map(({ labelKey, value }) => ({
                        label: t(labelKey),
                        value,
                      }))}
                      onChange={(v) => handleConfigChange({ staticPage: v })}
                    />
                  )
                ) : (
                  <>
                    {PAGE_OPTIONS.map(({ labelKey, value, descriptionKey }) => (
                      <Fragment key={value}>
                        {markPages(
                          [value],
                          <SettingToggleRow
                            title={t(labelKey)}
                            description={t(descriptionKey)}
                            enabled={config.pages[value]}
                            onToggle={(v) =>
                              handleConfigChange({
                                pages: { ...config.pages, [value]: v },
                              })
                            }
                          />
                        )}
                      </Fragment>
                    ))}
                    {mark(
                      ['pageSeconds'],
                      <SettingSliderRow
                        title={t('settings.pageTime')}
                        value={config.pageSeconds}
                        units={t('common:unit.second')}
                        min={3}
                        max={30}
                        step={1}
                        onChange={(v) => handleConfigChange({ pageSeconds: v })}
                      />
                    )}
                  </>
                )}
                {mark(
                  ['title'],
                  <div className="space-y-2 py-2">
                    <label className="text-sm text-slate-300">
                      {t('settings.header.title')}
                    </label>
                    <input
                      type="text"
                      value={config.title}
                      placeholder={t('settings.header.trackName')}
                      onChange={(e) =>
                        handleConfigChange({ title: e.target.value })
                      }
                      className="settings-field w-full"
                    />
                  </div>
                )}
                {mark(
                  ['showFocusCard'],
                  <SettingToggleRow
                    title={t('settings.focusCarCard.title')}
                    description={t('settings.focusCarCard.description')}
                    enabled={config.showFocusCard}
                    onToggle={(v) => handleConfigChange({ showFocusCard: v })}
                  />
                )}
                {config.showFocusCard && (
                  <SettingProps
                    widget={SETTING_ID}
                    config={config}
                    onChange={handleConfigChange}
                  >
                    <SettingsSection>
                      {mark(
                        ['showLastLap'],
                        <SettingProp path="showLastLap" />
                      )}
                      {mark(
                        ['showBestLap'],
                        <SettingProp path="showBestLap" />
                      )}
                    </SettingsSection>
                  </SettingProps>
                )}
                {mark(
                  ['phaseScreens'],
                  <SettingToggleRow
                    title={t('settings.startingGrid.title')}
                    description={t('settings.startingGrid.description')}
                    enabled={config.phaseScreens}
                    onToggle={(v) => handleConfigChange({ phaseScreens: v })}
                  />
                )}
                {mark(
                  ['driverNameFormat'],
                  <div className="py-2">
                    <DriverNameOptions
                      label={t('common:settingsPage.driverName')}
                      formats={NAME_FORMATS}
                      value={config.driverNameFormat}
                      onChange={(driverNameFormat) =>
                        handleConfigChange({ driverNameFormat })
                      }
                    />
                  </div>
                )}
              </SettingsSection>
            )}

            {tab === 'visibility' && (
              <SettingsSection title={t('common:settingsPage.visibility')}>
                {mark(
                  ['sessionVisibility'],
                  <SessionVisibility
                    sessionVisibility={config.sessionVisibility}
                    handleConfigChange={handleConfigChange}
                  />
                )}
              </SettingsSection>
            )}
          </div>
        );
      }}
    </BaseSettingsSection>
  );
};
