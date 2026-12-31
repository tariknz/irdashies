import { ToggleSwitch } from '../components/ToggleSwitch';
import { useAvailableSimulators, useDashboard } from '@irdashies/context';
import { SIMULATOR_IDS, SIMULATOR_LABELS } from '@irdashies/types';
import type { GeneralSettingsType } from '@irdashies/types';
import { BaseSettingsSection } from '../components/BaseSettingsSection';
import { LanguageSettings } from './LanguageSettings';
import { LmuJokerSettings } from './LmuJokerSettings';
import { useT } from '@irdashies/i18n';

const FONT_PRESETS = {
  lato: 'Lato',
  notosans: 'Noto Sans',
  figtree: 'Figtree',
  inter: 'Inter',
  roboto: 'Roboto',
};

const FONT_SIZE_PRESETS = {
  '4xs': 'general.fontSize.4xs',
  '3xs': 'general.fontSize.3xs',
  '2xs': 'general.fontSize.2xs',
  xs: 'general.fontSize.xs',
  sm: 'general.fontSize.sm',
  md: 'general.fontSize.md',
  lg: 'general.fontSize.lg',
  xl: 'general.fontSize.xl',
  '2xl': 'general.fontSize.2xl',
  '3xl': 'general.fontSize.3xl',
  '4xl': 'general.fontSize.4xl',
  '5xl': 'general.fontSize.5xl',
  '6xl': 'general.fontSize.6xl',
  '7xl': 'general.fontSize.7xl',
  '8xl': 'general.fontSize.8xl',
  '9xl': 'general.fontSize.9xl',
};

const FONT_WEIGHT_PRESETS = {
  light: 'general.fontWeight.light',
  normal: 'general.fontWeight.normal',
  medium: 'general.fontWeight.medium',
  semibold: 'general.fontWeight.semibold',
  bold: 'general.fontWeight.bold',
  extrabold: 'general.fontWeight.extrabold',
};

const FONT_WEIGHT_RESTRICTIONS: Record<string, string[]> = {
  lato: ['medium', 'semibold'],
};

const resolveFontWeight = (
  font: GeneralSettingsType['fontType'],
  weight: GeneralSettingsType['fontWeight']
) =>
  weight &&
  Object.hasOwn(FONT_WEIGHT_PRESETS, weight) &&
  !FONT_WEIGHT_RESTRICTIONS[font ?? 'lato']?.includes(weight)
    ? weight
    : 'normal';

/** By their English names, which are also their keys: `common:color.red`. */
export const HIGHLIGHT_COLOR_PRESETS = new Map([
  [15680580, 'Red'],
  [16347926, 'Orange'],
  [16096779, 'Amber'],
  [15381256, 'Yellow'],
  [8702998, 'Lime'],
  [2278750, 'Green'],
  [1096065, 'Emerald'],
  [1357990, 'Teal'],
  [440020, 'Cyan'],
  [960745, 'Sky'],
  [3395327, 'Blue'],
  [6514417, 'Indigo'],
  [9133302, 'Violet'],
  [11430911, 'Purple'],
  [14239471, 'Fuchsia'],
  [16734344, 'Pink'],
  [16007006, 'Rose'],
  [7434618, 'Zinc'],
  [7893356, 'Stone'],
]);

const COLOR_THEME_PRESETS: Record<string, string> = {
  default: 'general.theme.default',
  black: 'general.theme.black',
  zinc: 'general.theme.zinc',
  stone: 'general.theme.stone',
};

interface GeneralSettingsProps {
  previewMode?: boolean;
}

export const GeneralSettings = ({ previewMode }: GeneralSettingsProps = {}) => {
  const t = useT('settings');
  const { bridge, currentDashboard, onDashboardUpdated } = useDashboard();
  const availableSimulators = useAvailableSimulators();
  const savedSettings = currentDashboard?.generalSettings;
  const settings: GeneralSettingsType = {
    fontType: savedSettings?.fontType ?? 'lato',
    fontSize: savedSettings?.fontSize ?? 'sm',
    fontWeight: savedSettings?.fontWeight ?? 'normal',
    colorPalette: savedSettings?.colorPalette ?? 'default',
    highlightColor: savedSettings?.highlightColor ?? 960745,
    skipTaskbar: savedSettings?.skipTaskbar ?? true,
    disableHardwareAcceleration:
      savedSettings?.disableHardwareAcceleration ?? false,
    enableAutoStart: savedSettings?.enableAutoStart ?? false,
    startMinimized: savedSettings?.startMinimized ?? false,
    closeToTray: savedSettings?.closeToTray ?? true,
    simulator: savedSettings?.simulator ?? 'auto',
    compactMode: savedSettings?.compactMode ?? 'off',
    cornerRadius: savedSettings?.cornerRadius ?? 100,
    overlayAlwaysOnTop: savedSettings?.overlayAlwaysOnTop ?? true,
    overlayWindowMode:
      savedSettings?.overlayWindowMode === 'widget' ? 'widget' : 'display',
    enableNetworkAccess: savedSettings?.enableNetworkAccess ?? false,
    enableWebServer: savedSettings?.enableWebServer ?? true,
    editMode: {
      pixelDistances: savedSettings?.editMode?.pixelDistances ?? false,
      snapToGrid: savedSettings?.editMode?.snapToGrid ?? false,
      resizeScalesContent:
        savedSettings?.editMode?.resizeScalesContent ?? false,
    },
  };

  if (!currentDashboard || !onDashboardUpdated) {
    return <>{t('common:action.loading')}</>;
  }

  const updateDashboard = (
    changes:
      | Partial<GeneralSettingsType>
      | ((current: GeneralSettingsType) => Partial<GeneralSettingsType>)
  ) => {
    let saved = false;
    onDashboardUpdated((dashboard) => {
      const current = dashboard.generalSettings ?? {};
      saved = true;
      return {
        ...dashboard,
        generalSettings: {
          ...current,
          ...(typeof changes === 'function' ? changes(current) : changes),
        },
      };
    });
    return saved;
  };

  const FONT_SIZE_VALUES: (keyof typeof FONT_SIZE_PRESETS)[] = [
    '4xs',
    '3xs',
    '2xs',
    'xs',
    'sm',
    'md',
    'lg',
    'xl',
    '2xl',
    '3xl',
    '4xl',
    '5xl',
    '6xl',
    '7xl',
    '8xl',
    '9xl',
  ];

  const getSliderValue = (size: string | undefined): number => {
    const index = FONT_SIZE_VALUES.indexOf(
      size as keyof typeof FONT_SIZE_PRESETS
    );
    return index >= 0 ? index : 1; // Default to 1 (sm) if not found
  };

  const getSizeFromSliderValue = (
    value: number
  ): keyof typeof FONT_SIZE_PRESETS => {
    return FONT_SIZE_VALUES[value] || 'sm';
  };

  const handleFontChange = (
    newFont: 'lato' | 'notosans' | 'figtree' | 'inter' | 'roboto'
  ) => {
    updateDashboard((current) => ({
      fontType: newFont,
      fontWeight: resolveFontWeight(newFont, current.fontWeight),
    }));
  };

  const handleFontSizeChange = (
    newSize:
      | '4xs'
      | '3xs'
      | '2xs'
      | 'xs'
      | 'sm'
      | 'md'
      | 'lg'
      | 'xl'
      | '2xl'
      | '3xl'
      | '4xl'
      | '5xl'
      | '6xl'
      | '7xl'
      | '8xl'
      | '9xl'
  ) => {
    updateDashboard({ fontSize: newSize });
  };

  const handleFontWeightChange = (
    newWeight: 'light' | 'normal' | 'medium' | 'semibold' | 'bold' | 'extrabold'
  ) => {
    updateDashboard({ fontWeight: newWeight });
  };

  const restrictedWeights =
    FONT_WEIGHT_RESTRICTIONS[settings.fontType ?? ''] ?? [];

  const filteredWeights = Object.fromEntries(
    Object.entries(FONT_WEIGHT_PRESETS).filter(
      ([key]) => !restrictedWeights.includes(key)
    )
  );

  const resolvedFontWeight = resolveFontWeight(
    settings.fontType,
    settings.fontWeight
  );

  const handleSliderChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const sliderValue = parseInt(event.target.value);
    const newSize = getSizeFromSliderValue(sliderValue);
    handleFontSizeChange(newSize);
  };

  const handleColorThemeChange = (
    newTheme: GeneralSettingsType['colorPalette']
  ) => {
    updateDashboard({ colorPalette: newTheme });
  };

  const handleHighlightColorChange = (newColor: number) => {
    updateDashboard({ highlightColor: newColor });
  };

  const handleSkipTaskbarChange = (enabled: boolean) => {
    updateDashboard({ skipTaskbar: enabled });
  };

  const handleDisableHardwareAccelerationChange = (enabled: boolean) => {
    updateDashboard({ disableHardwareAcceleration: enabled });
  };

  const handleAutoStartChange = (enabled: boolean) => {
    if (updateDashboard({ enableAutoStart: enabled }))
      bridge.setAutoStart(enabled);
  };

  const handleStartMinimizedChange = (enabled: boolean) => {
    updateDashboard({ startMinimized: enabled });
  };

  const handleCloseToTrayChange = (enabled: boolean) => {
    updateDashboard({ closeToTray: enabled });
  };

  const handleSimulatorChange = (
    selectedSimulator: NonNullable<GeneralSettingsType['simulator']>
  ) => {
    if (updateDashboard({ simulator: selectedSimulator })) {
      bridge.notifySimulatorPreferenceChanged?.();
    }
  };

  const handleCompactModeChange = (
    selectedCompactMode: NonNullable<GeneralSettingsType['compactMode']>
  ) => {
    updateDashboard({ compactMode: selectedCompactMode });
  };

  const handleOverlayAlwaysOnTopChange = (enabled: boolean) => {
    updateDashboard({ overlayAlwaysOnTop: enabled });
  };

  const handleIndividualWindowsChange = (enabled: boolean) => {
    updateDashboard({ overlayWindowMode: enabled ? 'widget' : 'display' });
  };

  const handleNetworkAccessChange = (enabled: boolean) => {
    updateDashboard({ enableNetworkAccess: enabled });
  };

  const handleWebServerChange = (enabled: boolean) => {
    updateDashboard({ enableWebServer: enabled });
  };

  const handleShowEditModePixelDistancesChange = (enabled: boolean) => {
    updateDashboard((current) => ({
      editMode: { ...current.editMode, pixelDistances: enabled },
    }));
  };

  const handleSnapEditModeWidgetsToGridChange = (enabled: boolean) => {
    updateDashboard((current) => ({
      editMode: { ...current.editMode, snapToGrid: enabled },
    }));
  };

  const handleResizeScalesContentChange = (enabled: boolean) => {
    updateDashboard((current) => ({
      editMode: { ...current.editMode, resizeScalesContent: enabled },
    }));
  };

  return (
    <div className="flex min-h-0 h-full flex-col">
      <header className="flex-none border-b border-slate-700 px-1 pb-5 pt-1">
        <h2 className="mb-1 text-xl font-semibold tracking-tight text-white">
          {t('general.title')}
        </h2>
        <p className="text-sm text-slate-400">{t('general.description')}</p>
      </header>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto pt-5 pr-1 [scrollbar-gutter:stable]">
        {!previewMode && <LanguageSettings />}
        <section className="space-y-5 rounded-lg border border-slate-700 bg-slate-800/40 p-4">
          <div>
            <h3 className="text-lg font-semibold text-slate-200">
              {t('general.appearance.title')}
            </h3>
            <p className="mt-1 text-sm text-slate-400">
              {t('general.appearance.description')}
            </p>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] items-center gap-x-5 gap-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-md font-medium text-slate-200">
                {t('general.font.title')}
              </h4>
            </div>
            <div className="min-w-0">
              <select
                aria-label={t('general.font.ariaLabel')}
                value={settings.fontType ?? 'lato'}
                onChange={(e) =>
                  handleFontChange(
                    e.target.value as NonNullable<
                      GeneralSettingsType['fontType']
                    >
                  )
                }
                className="settings-field w-full"
              >
                {Object.entries(FONT_PRESETS).map(([key, value]) => (
                  <option key={key} value={key}>
                    {value}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] items-center gap-x-5 gap-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-md font-medium text-slate-200">
                {t('general.fontWeight.title')}
              </h4>
            </div>
            <div className="min-w-0">
              <select
                aria-label={t('general.fontWeight.ariaLabel')}
                value={resolvedFontWeight}
                onChange={(e) =>
                  handleFontWeightChange(
                    e.target.value as NonNullable<
                      GeneralSettingsType['fontWeight']
                    >
                  )
                }
                className="settings-field w-full"
              >
                {Object.entries(filteredWeights).map(([key, textKey]) => (
                  <option key={key} value={key}>
                    {t(textKey)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] items-center gap-x-5 gap-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-md font-medium text-slate-200">
                {t('general.fontSize.title')}
              </h4>
              <div className="flex items-center gap-2">
                <span className="text-sm text-slate-300">
                  {t(FONT_SIZE_PRESETS[settings.fontSize ?? 'sm'])}
                </span>
              </div>
            </div>

            <div className="min-w-0">
              <input
                aria-label={t('general.fontSize.ariaLabel')}
                type="range"
                min="0"
                max="15"
                step="1"
                value={getSliderValue(settings.fontSize)}
                onChange={handleSliderChange}
                className="w-full h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer slider accent-accent-500"
              />
            </div>
          </div>

          <figure
            aria-label={t('general.fontSample.title')}
            className="space-y-2 border-y border-slate-700 py-3"
          >
            <figcaption className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-slate-400">
              <span>{t('general.fontSample.title')}</span>
              <span>
                {FONT_PRESETS[settings.fontType ?? 'lato']} /{' '}
                {t(FONT_WEIGHT_PRESETS[resolvedFontWeight])} /{' '}
                {t(FONT_SIZE_PRESETS[settings.fontSize ?? 'sm'])}
              </span>
            </figcaption>
            <p
              className={`overlay-window overlay-theme-${settings.fontSize ?? 'sm'} overlay-theme-font-face-${settings.fontType ?? 'lato'} overlay-theme-font-weight-${resolvedFontWeight} text-base break-words text-slate-200`}
            >
              {t('general.fontSample.text')}
            </p>
          </figure>

          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] items-center gap-x-5 gap-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-md font-medium text-slate-200">
                {t('general.compactMode.title')}
              </h4>
            </div>
            <div className="min-w-0">
              <select
                aria-label={t('general.compactMode.ariaLabel')}
                value={settings.compactMode ?? 'off'}
                onChange={(e) =>
                  handleCompactModeChange(
                    e.target.value as NonNullable<
                      GeneralSettingsType['compactMode']
                    >
                  )
                }
                className="settings-field w-full"
              >
                <option value="off">{t('general.compactMode.off')}</option>
                <option value="compact">
                  {t('general.compactMode.compact')}
                </option>
                <option value="ultra">{t('general.compactMode.ultra')}</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] items-center gap-x-5 gap-y-2">
            <div
              className="flex flex-wrap items-center justify-between gap-2"
              title={t('general.cornerRadius.description')}
            >
              <h4 className="text-md font-medium text-slate-200">
                {t('general.cornerRadius.title')}
              </h4>
              <span className="text-sm tabular-nums text-slate-300">
                {settings.cornerRadius === 0
                  ? t('general.cornerRadius.square')
                  : `${settings.cornerRadius}%`}
              </span>
            </div>
            <div className="min-w-0">
              <input
                aria-label={t('general.cornerRadius.ariaLabel')}
                type="range"
                min="0"
                max="400"
                step="25"
                value={settings.cornerRadius}
                onChange={(e) =>
                  updateDashboard({ cornerRadius: Number(e.target.value) })
                }
                className="w-full h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer slider accent-accent-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] items-center gap-x-5 gap-y-2">
            <h4 className="text-md font-medium text-slate-200">
              {t('general.colorTheme.title')}
            </h4>
            <select
              aria-label={t('general.colorTheme.ariaLabel')}
              value={settings.colorPalette ?? 'default'}
              onChange={(e) =>
                handleColorThemeChange(
                  e.target.value as GeneralSettingsType['colorPalette']
                )
              }
              className="settings-field w-full"
            >
              {Object.entries(COLOR_THEME_PRESETS).map(([key, value]) => (
                <option key={key} value={key}>
                  {t(value)}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] items-center gap-x-5 gap-y-2">
            <h4 className="text-md font-medium text-slate-200">
              {t('general.highlightColor.title')}
            </h4>
            <select
              aria-label={t('general.highlightColor.ariaLabel')}
              value={settings.highlightColor ?? 960745}
              onChange={(e) =>
                handleHighlightColorChange(parseInt(e.target.value))
              }
              className="settings-field w-full"
            >
              {Array.from(HIGHLIGHT_COLOR_PRESETS.entries()).map(
                ([key, value]) => (
                  <option key={key} value={key}>
                    {t(`common:color.${value.toLowerCase()}`)}
                  </option>
                )
              )}
            </select>
          </div>
        </section>
        <BaseSettingsSection
          title={t('general.editMode.title')}
          description={t('general.editMode.description')}
        >
          <div className="flex items-center justify-between gap-4">
            <div>
              <h4
                id="show-edit-mode-pixel-distances-label"
                className="text-md font-medium text-slate-300"
              >
                {t('general.pixelDistances.title')}
              </h4>
              <p className="text-sm text-slate-500 pr-8">
                {t('general.pixelDistances.description')}
              </p>
            </div>
            <ToggleSwitch
              enabled={settings.editMode?.pixelDistances ?? false}
              onToggle={(checked) =>
                handleShowEditModePixelDistancesChange(checked)
              }
              ariaLabelledBy="show-edit-mode-pixel-distances-label"
            />
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <h4
                id="snap-edit-mode-widgets-to-grid-label"
                className="text-md font-medium text-slate-300"
              >
                {t('general.snapToGrid.title')}
              </h4>
              <p className="text-sm text-slate-500 pr-8">
                {t('general.snapToGrid.description')}
              </p>
            </div>
            <ToggleSwitch
              enabled={settings.editMode?.snapToGrid ?? false}
              onToggle={(checked) =>
                handleSnapEditModeWidgetsToGridChange(checked)
              }
              ariaLabelledBy="snap-edit-mode-widgets-to-grid-label"
            />
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <h4
                id="resize-scales-content-label"
                className="text-md font-medium text-slate-300"
              >
                {t('general.resizingScales.title')}
              </h4>
              <p className="text-sm text-slate-500 pr-8">
                {t('general.resizingScales.description')}
              </p>
            </div>
            <ToggleSwitch
              enabled={settings.editMode?.resizeScalesContent ?? false}
              onToggle={(checked) => handleResizeScalesContentChange(checked)}
              ariaLabelledBy="resize-scales-content-label"
            />
          </div>
        </BaseSettingsSection>

        {previewMode && (
          <div className="p-3 bg-slate-700/50 rounded text-sm text-slate-400">
            {t('general.desktopOnlyNote')}
          </div>
        )}

        {!previewMode && (
          <section className="space-y-6 rounded-lg border border-slate-700 bg-slate-800/40 p-4">
            <h3 className="text-lg font-semibold text-slate-200">
              {t('general.application.title')}
            </h3>
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h4
                    id="individual-overlay-windows-label"
                    className="text-md font-medium text-slate-200"
                  >
                    {t('general.individualWindows.title')}
                  </h4>
                  <p className="text-sm text-slate-400">
                    {t('general.individualWindows.description')}
                  </p>
                  <p className="text-sm text-amber-300">
                    {t('general.individualWindows.warning')}
                  </p>
                </div>
                <ToggleSwitch
                  enabled={settings.overlayWindowMode === 'widget'}
                  onToggle={handleIndividualWindowsChange}
                  ariaLabelledBy="individual-overlay-windows-label"
                />
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h4
                    id="skip-taskbar-label"
                    className="text-md font-medium text-slate-200"
                  >
                    {t('general.hideFromTaskbar.title')}
                  </h4>
                  <p className="text-sm text-slate-400">
                    {t('general.hideFromTaskbar.description')}
                  </p>
                </div>
                <ToggleSwitch
                  enabled={settings.skipTaskbar ?? true}
                  onToggle={(checked) => handleSkipTaskbarChange(checked)}
                  ariaLabelledBy="skip-taskbar-label"
                />
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h4
                    id="overlay-always-on-top-label"
                    className="text-md font-medium text-slate-200"
                  >
                    {t('general.alwaysOnTop.title')}
                  </h4>
                  <p className="text-sm text-slate-400">
                    {t('general.alwaysOnTop.description')}
                  </p>
                </div>
                <ToggleSwitch
                  enabled={settings.overlayAlwaysOnTop ?? true}
                  onToggle={(checked) =>
                    handleOverlayAlwaysOnTopChange(checked)
                  }
                  ariaLabelledBy="overlay-always-on-top-label"
                />
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h4
                    id="enable-web-server-label"
                    className="text-md font-medium text-slate-200"
                  >
                    {t('general.webServer.title')}
                  </h4>
                  <p className="text-sm text-slate-400">
                    {t('general.webServer.description')}
                  </p>
                </div>
                <ToggleSwitch
                  enabled={settings.enableWebServer ?? true}
                  onToggle={(checked) => handleWebServerChange(checked)}
                  ariaLabelledBy="enable-web-server-label"
                />
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h4
                    id="enable-network-access-label"
                    className="text-md font-medium text-slate-200"
                  >
                    {t('general.networkAccess.title')}
                  </h4>
                  <p className="text-sm text-slate-400">
                    {t('general.networkAccess.description')}
                  </p>
                </div>
                <ToggleSwitch
                  enabled={settings.enableNetworkAccess ?? false}
                  onToggle={(checked) => handleNetworkAccessChange(checked)}
                  ariaLabelledBy="enable-network-access-label"
                />
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h4
                    id="hardware-acceleration-label"
                    className="text-md font-medium text-slate-200"
                  >
                    {t('general.hardwareAcceleration.title')}
                  </h4>
                  <p className="text-sm text-slate-400">
                    {t('general.hardwareAcceleration.description')}
                  </p>
                </div>
                <ToggleSwitch
                  enabled={!(settings.disableHardwareAcceleration ?? false)}
                  onToggle={(checked) =>
                    handleDisableHardwareAccelerationChange(!checked)
                  }
                  ariaLabelledBy="hardware-acceleration-label"
                />
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h4
                    id="auto-start-label"
                    className="text-md font-medium text-slate-200"
                  >
                    {t('general.startOnStartup.title')}
                  </h4>
                  <p className="text-sm text-slate-400">
                    {t('general.startOnStartup.description')}
                  </p>
                </div>
                <ToggleSwitch
                  enabled={settings.enableAutoStart ?? true}
                  onToggle={(checked) => handleAutoStartChange(checked)}
                  ariaLabelledBy="auto-start-label"
                />
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h4
                    id="start-minimized-label"
                    className="text-md font-medium text-slate-200"
                  >
                    {t('general.startMinimized.title')}
                  </h4>
                  <p className="text-sm text-slate-400">
                    {t('general.startMinimized.description')}
                  </p>
                </div>
                <ToggleSwitch
                  enabled={settings.startMinimized ?? false}
                  onToggle={(checked) => handleStartMinimizedChange(checked)}
                  ariaLabelledBy="start-minimized-label"
                />
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h4
                    id="close-to-tray-label"
                    className="text-md font-medium text-slate-200"
                  >
                    {t('general.closeToTray.title')}
                  </h4>
                  <p className="text-sm text-slate-400">
                    {t('general.closeToTray.description')}
                  </p>
                </div>
                <ToggleSwitch
                  enabled={settings.closeToTray ?? true}
                  onToggle={(checked) => handleCloseToTrayChange(checked)}
                  ariaLabelledBy="close-to-tray-label"
                />
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h4 className="text-md font-medium text-slate-200">
                    {t('general.simulator.title')}
                  </h4>
                  <p className="text-sm text-slate-400">
                    {t('general.simulator.description')}
                  </p>
                </div>
                <select
                  value={settings.simulator ?? 'auto'}
                  onChange={(e) =>
                    handleSimulatorChange(
                      e.target.value as NonNullable<
                        GeneralSettingsType['simulator']
                      >
                    )
                  }
                  className="settings-field shrink-0"
                >
                  <option value="auto">{t('general.simulator.auto')}</option>
                  {SIMULATOR_IDS.map((id) => {
                    // Listed but disabled when this build has no source for it,
                    // which says more than omitting it would: the option
                    // silently vanishing reads as the feature being gone.
                    const unavailable = !availableSimulators.includes(id);
                    return (
                      <option key={id} value={id} disabled={unavailable}>
                        {unavailable
                          ? t('general.simulator.notAvailable', {
                              simulator: SIMULATOR_LABELS[id],
                            })
                          : SIMULATOR_LABELS[id]}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>
          </section>
        )}

        {!previewMode && <LmuJokerSettings />}
      </div>
    </div>
  );
};
