import { useState, useEffect } from 'react';
import { GithubLogoIcon, DiscordLogoIcon } from '@phosphor-icons/react';
import { useDashboard } from '@irdashies/context';
import logger from '@irdashies/utils/logger';
import { Trans } from 'react-i18next';
import { useT } from '@irdashies/i18n';

export const AboutSettings = () => {
  const t = useT('settings');
  const { version, bridge } = useDashboard();
  const [analyticsEnabled, setAnalyticsEnabled] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [sharingError, setSharingError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  useEffect(() => {
    const loadOptOut = async () => {
      try {
        const optOut = await bridge.getAnalyticsOptOut();
        setAnalyticsEnabled(optOut === false);
        setSharing((await bridge.getPitTimingSharing?.()) === true);
      } catch (error) {
        setSharingError(true);
        logger.error('Failed to load analytics preferences:', error);
      } finally {
        setIsLoading(false);
      }
    };

    loadOptOut();
  }, [bridge]);

  const handleTimingChange = async (checked: boolean) => {
    if (!bridge.setPitTimingSharing) return;
    setSaving(true);
    try {
      await bridge.setPitTimingSharing(checked);
      setSharing(checked);
      setSharingError(false);
    } catch (error) {
      setSharingError(true);
      logger.error('Failed to save pit timing preference:', error);
    } finally {
      setSaving(false);
    }
  };

  const handleAnalyticsChange = async (checked: boolean) => {
    try {
      await bridge.setAnalyticsOptOut(!checked);
      setAnalyticsEnabled(checked);
    } catch (error) {
      logger.error('Failed to update analytics opt-out setting:', error);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="flex flex-col gap-6">
        <div>
          <h2 className="mb-5 border-b border-slate-700 pb-5 pt-1 text-xl font-semibold tracking-tight text-white">
            {t('about.title')}
          </h2>
          <p className="text-slate-300">{t('about.description')}</p>
        </div>

        <div className="flex flex-col gap-2">
          <h3 className="text-lg font-semibold">{t('about.version')}</h3>
          <p className="text-slate-300">{version}</p>
        </div>

        <div className="flex flex-col gap-4">
          <h3 className="text-lg font-semibold">{t('about.connect')}</h3>

          <a
            href="https://github.com/tariknz/irdashies"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 text-slate-300 hover:text-white transition-colors w-fit"
          >
            <GithubLogoIcon size={24} weight="bold" />
            <span>{t('about.gitHubRepository')}</span>
          </a>

          <a
            href="https://discord.gg/YMAqduF2Ft"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 text-slate-300 hover:text-white transition-colors w-fit"
          >
            <DiscordLogoIcon size={24} weight="bold" />
            <span>{t('about.joinOurDiscordCommunity')}</span>
          </a>
        </div>

        <div className="flex flex-col gap-4 mb-2">
          <div>
            <h3 className="text-lg font-semibold">
              {t('about.privacy.title')}
            </h3>
            <p className="text-sm text-slate-400">
              {t('about.privacy.lastUpdated')}
            </p>
          </div>

          <div className="text-sm text-slate-400">
            <div className="mb-2">{t('about.privacy.intro')}</div>

            <div>
              <h3 className="text-sm font-medium mb-2 text-slate-300">
                {t('about.collected.title')}
              </h3>
              <p className="mb-2">{t('about.collected.intro')}</p>
              <ul className="space-y-2 ml-4 list-disc list-outside">
                <li>
                  <Trans
                    t={t}
                    i18nKey="about.collected.settings"
                    components={{
                      1: <strong className="text-slate-300" />,
                      2: <br />,
                    }}
                  />
                </li>
                <li>
                  <Trans
                    t={t}
                    i18nKey="about.collected.pitLane"
                    components={{
                      1: <strong className="text-slate-300" />,
                      2: <br />,
                    }}
                  />
                </li>
                <li>
                  <Trans
                    t={t}
                    i18nKey="about.collected.radarPoleSide"
                    components={{
                      1: <strong className="text-slate-300" />,
                      2: <br />,
                    }}
                  />
                </li>
                <li>
                  <Trans
                    t={t}
                    i18nKey="about.collected.simulators"
                    components={{
                      1: <strong className="text-slate-300" />,
                      2: <br />,
                    }}
                  />
                </li>
                <li>
                  <Trans
                    t={t}
                    i18nKey="about.collected.system"
                    components={{
                      1: <strong className="text-slate-300" />,
                      2: <br />,
                    }}
                  />
                </li>
                <li>
                  <Trans
                    t={t}
                    i18nKey="about.collected.errors"
                    components={{
                      1: <strong className="text-slate-300" />,
                      2: <br />,
                    }}
                  />
                </li>
                <li>
                  <Trans
                    t={t}
                    i18nKey="about.collected.usage"
                    components={{
                      1: <strong className="text-slate-300" />,
                      2: <br />,
                    }}
                  />
                </li>
              </ul>
            </div>

            <div className="pt-2">
              <h3 className="text-sm font-medium mb-2 text-slate-300">
                {t('about.how.title')}
              </h3>
              <p className="mb-2">{t('about.how.intro')}</p>
              <ul className="space-y-1 ml-2 list-disc list-inside">
                <li>{t('about.how.ipAddress')}</li>
                <li>{t('about.how.sessionRecording')}</li>
                <li>{t('about.how.autocapture')}</li>
              </ul>
            </div>

            <div className="pt-2">
              <h3 className="text-sm font-medium mb-2 text-slate-300">
                {t('about.important.title')}
              </h3>
              <ul className="space-y-1.5 ml-2 list-disc list-inside">
                <li>{t('about.important.noPersonalInformation')}</li>
                <li>{t('about.important.anonymised')}</li>
                <li>{t('about.important.notSold')}</li>
                <li>{t('about.important.hosting')}</li>
              </ul>
            </div>

            <div className="pt-2">
              <h3 className="text-sm font-medium mb-2 text-slate-300">
                {t('about.legalBasis.title')}
              </h3>
              <p>{t('about.legalBasis.description')}</p>
            </div>

            <div className="pt-2">
              <h3 className="text-sm font-medium mb-2 text-slate-300">
                {t('about.retention.title')}
              </h3>
              <p>{t('about.retention.description')}</p>
            </div>

            <div className="pt-2">
              <h3 className="text-sm font-medium mb-2 text-slate-300">
                {t('about.choices.title')}
              </h3>
              <p>{t('about.choices.description')}</p>
            </div>

            <div className="pt-2">
              <h3 className="text-sm font-medium mb-2 text-slate-300">
                {t('about.contact.title')}
              </h3>
              <p className="mb-2">{t('about.contact.description')}</p>
              <a
                href="https://github.com/tariknz/irdashies"
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-300 hover:text-white transition-colors underline"
              >
                https://github.com/tariknz/irdashies
              </a>
            </div>
          </div>

          <div className="flex items-start gap-3 p-4 bg-slate-800/50 rounded-lg border border-slate-700">
            <input
              type="checkbox"
              id="analytics-enabled"
              checked={analyticsEnabled}
              onChange={(e) => handleAnalyticsChange(e.target.checked)}
              disabled={isLoading}
              className="mt-1 w-4 h-4 text-accent-600 bg-slate-700 border-settings-boundary rounded focus:ring-accent-500 focus:ring-2 disabled:opacity-50"
            />
            <label
              htmlFor="analytics-enabled"
              className="flex-1 text-sm text-slate-300 cursor-pointer"
            >
              <span className="font-medium">{t('about.analytics.title')}</span>
              <p className="mt-1 text-slate-400">
                {t('about.analytics.description')}
              </p>
              <p className="mt-2 text-slate-400 font-bold">
                {t('about.analytics.restartNote')}
              </p>
            </label>
          </div>
          {bridge.getPitTimingSharing && bridge.setPitTimingSharing && (
            <div className="flex items-start gap-3 p-4 bg-slate-800/50 rounded-lg border border-slate-700">
              <input
                type="checkbox"
                id="share-pit-timings"
                checked={sharing}
                onChange={(e) => handleTimingChange(e.target.checked)}
                disabled={
                  isLoading || saving || (!analyticsEnabled && !sharing)
                }
                className="mt-1 w-4 h-4 text-accent-600 bg-slate-700 border-settings-boundary rounded focus:ring-accent-500 focus:ring-2 disabled:opacity-50"
              />
              <label
                htmlFor="share-pit-timings"
                className="flex-1 text-sm text-slate-300 cursor-pointer"
              >
                <span className="font-medium">
                  {t('about.pitTiming.title')}
                </span>
                <p className="mt-1 text-slate-400">
                  {t('about.pitTiming.description')}
                </p>
                {!analyticsEnabled && !isLoading && (
                  <p className="mt-2 text-slate-300">
                    {t('about.pitTiming.disabled')}
                  </p>
                )}
                {sharingError && (
                  <p role="alert" className="mt-2 text-red-300">
                    {t('about.pitTiming.error')}
                  </p>
                )}
              </label>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
