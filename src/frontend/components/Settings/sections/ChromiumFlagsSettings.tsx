import { useEffect, useState } from 'react';
import type { ChromiumFlagsType } from '@irdashies/types';
import { DEFAULT_CHROMIUM_FLAGS } from '@irdashies/types';
import { SettingToggleRow } from '../components/SettingToggleRow';
import { SettingSelectRow } from '../components/SettingSelectRow';
import { SettingsSection } from '../components/SettingSection';
import logger from '@irdashies/utils/logger';
import { Trans } from 'react-i18next';
import { useT } from '@irdashies/i18n';

const ANGLE_OPTIONS: {
  label: string;
  value: NonNullable<ChromiumFlagsType['angleBackend']>;
}[] = [
  { label: 'chromiumFlags.backend.default', value: 'default' },
  { label: 'chromiumFlags.backend.opengl', value: 'gl' },
  { label: 'chromiumFlags.backend.d3d11', value: 'd3d11' },
  { label: 'chromiumFlags.backend.d3d9', value: 'd3d9' },
  { label: 'chromiumFlags.backend.vulkan', value: 'vulkan' },
  { label: 'chromiumFlags.backend.metal', value: 'metal' },
];

const PLACEHOLDER = `# One switch per line, no leading "--"
# Examples:
# disable-gpu-vsync
# force-color-profile=srgb`;

export const ChromiumFlagsSettings = () => {
  const t = useT('settings');
  const [flags, setFlags] = useState<ChromiumFlagsType | null>(() => {
    if (!window.chromiumFlagsBridge) {
      logger.warn('chromiumFlagsBridge unavailable; using defaults');
      return { ...DEFAULT_CHROMIUM_FLAGS };
    }
    return null;
  });

  useEffect(() => {
    if (!window.chromiumFlagsBridge) return;

    window.chromiumFlagsBridge
      .getFlags()
      .then((loaded) => setFlags({ ...DEFAULT_CHROMIUM_FLAGS, ...loaded }))
      .catch((err) => {
        logger.error('Failed to load chromium flags', err);
        setFlags({ ...DEFAULT_CHROMIUM_FLAGS });
      });
  }, []);

  if (!flags) {
    return (
      <div className="px-4 text-sm text-slate-400">
        {t('common:action.loading')}
      </div>
    );
  }

  const persist = (next: ChromiumFlagsType) => {
    setFlags(next);
    window.chromiumFlagsBridge?.saveFlags(next).catch((err) => {
      logger.error('Failed to save chromium flags', err);
    });
  };

  const update = <K extends keyof ChromiumFlagsType>(
    key: K,
    value: ChromiumFlagsType[K]
  ) => {
    persist({ ...flags, [key]: value });
  };

  const featuresToList = (text: string): string[] =>
    text
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto min-h-0 pb-4 space-y-6">
        <p className="text-sm text-slate-400 px-4">
          {t('chromiumFlags.description')}
        </p>

        <SettingsSection title={t('chromiumFlags.recommendedFixes')}>
          <SettingToggleRow
            title={t('chromiumFlags.disableNativeWindowOcclusion.title')}
            description={t(
              'chromiumFlags.disableNativeWindowOcclusion.description'
            )}
            enabled={flags.disableNativeWinOcclusion ?? false}
            onToggle={(v) => update('disableNativeWinOcclusion', v)}
          />

          <SettingSelectRow
            title={t('chromiumFlags.angleGraphicsBackend.title')}
            description={t('chromiumFlags.angleGraphicsBackend.description')}
            value={flags.angleBackend ?? 'default'}
            options={ANGLE_OPTIONS.map((option) => ({
              ...option,
              label: t(option.label),
            }))}
            onChange={(v) => update('angleBackend', v)}
          />

          <SettingToggleRow
            title={t('chromiumFlags.disableDirectComposition.title')}
            description={t(
              'chromiumFlags.disableDirectComposition.description'
            )}
            enabled={flags.disableDirectComposition ?? false}
            onToggle={(v) => update('disableDirectComposition', v)}
          />
        </SettingsSection>

        <SettingsSection title={t('chromiumFlags.additionalFeatures')}>
          <div className="space-y-2">
            <h4 className="text-md font-medium text-slate-300">
              {t('chromiumFlags.disableFeatures.title')}
            </h4>
            <p className="text-sm text-slate-500">
              <Trans
                t={t}
                i18nKey="chromiumFlags.disableFeatures.description"
                components={{ 1: <code className="text-slate-400" /> }}
              />
            </p>
            <textarea
              className="settings-field w-full resize-y font-mono"
              rows={2}
              value={(flags.disableFeatures ?? []).join(', ')}
              onChange={(e) =>
                update('disableFeatures', featuresToList(e.target.value))
              }
              placeholder={t('chromiumFlags.disableFeatures.placeholder')}
            />
          </div>

          <div className="space-y-2">
            <h4 className="text-md font-medium text-slate-300">
              {t('chromiumFlags.enableFeatures.title')}
            </h4>
            <p className="text-sm text-slate-500">
              <Trans
                t={t}
                i18nKey="chromiumFlags.enableFeatures.description"
                components={{ 1: <code className="text-slate-400" /> }}
              />
            </p>
            <textarea
              className="settings-field w-full resize-y font-mono"
              rows={2}
              value={(flags.enableFeatures ?? []).join(', ')}
              onChange={(e) =>
                update('enableFeatures', featuresToList(e.target.value))
              }
              placeholder={t('chromiumFlags.enableFeatures.placeholder')}
            />
          </div>
        </SettingsSection>

        <SettingsSection title={t('chromiumFlags.customSwitches.title')}>
          <p className="text-sm text-slate-500">
            <Trans
              t={t}
              i18nKey="chromiumFlags.customSwitches.description"
              components={{
                1: <code className="text-slate-400" />,
                2: <code className="text-slate-400" />,
                3: <code className="text-slate-400" />,
                4: <code className="text-slate-400" />,
              }}
            />
          </p>
          <textarea
            className="settings-field w-full resize-y font-mono"
            rows={6}
            value={flags.customSwitches ?? ''}
            onChange={(e) => update('customSwitches', e.target.value)}
            placeholder={PLACEHOLDER}
            spellCheck={false}
          />
        </SettingsSection>

        <div className="px-4">
          <button
            type="button"
            onClick={() => persist({ ...DEFAULT_CHROMIUM_FLAGS })}
            className="text-xs text-amber-400 hover:text-amber-300 underline underline-offset-2 transition-colors cursor-pointer"
          >
            {t('chromiumFlags.resetAll')}
          </button>
        </div>
      </div>
    </div>
  );
};
