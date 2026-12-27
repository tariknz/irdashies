import type { ReactNode } from 'react';
import {
  ArrowSquareOutIcon,
  FolderOpenIcon,
  QuestionIcon,
  UploadSimpleIcon,
} from '@phosphor-icons/react';
import { Trans } from 'react-i18next';
import { useT } from '@irdashies/i18n';
import { SettingsSection } from '../components/SettingSection';
import garage61ExportMenu from '../../../assets/img/garage61-export-csv.png';

/** A file path or column name, set apart from the prose around it. */
const Mono = ({ children }: { children?: ReactNode }) => (
  <span className="rounded bg-slate-900/60 px-1 py-0.5 font-mono text-[0.9em] text-slate-300">
    {children}
  </span>
);

/** The name of an import button on the Trace tab, with the button's icon. */
const ImportButtonName = ({ children }: { children?: ReactNode }) => (
  <span className="inline-flex items-center gap-1 text-slate-300">
    <UploadSimpleIcon size={13} />
    {children}
  </span>
);

/** One numbered step, with the number in its own column so text lines up. */
const Step = ({ n, children }: { n: number; children: ReactNode }) => (
  <li className="flex gap-2">
    <span className="flex-none font-semibold text-slate-400">{n}.</span>
    <span>{children}</span>
  </li>
);

const Note = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-slate-400">{children}</p>
);

/** Groups a few notes under their own line, for the multi-topic sections. */
const Topic = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="space-y-1.5">
    <h4 className="text-sm font-semibold text-slate-300">{title}</h4>
    {children}
  </div>
);

/**
 * The two import paths explained in the panel that offers them.
 *
 * Both are things the driver has to do outside irDashies before the buttons on
 * the Trace tab do anything, and neither is discoverable from the buttons
 * themselves — which is exactly the gap this tab fills. Static content only:
 * anything here that depends on settings belongs on the tab that owns it.
 */
export const LapTraceHelp = () => {
  const t = useT('widgets/laptrace');
  return (
    <div className="space-y-5">
      <SettingsSection title={t('settings.help.intro.title')}>
        <Note>{t('settings.help.intro.description')}</Note>
      </SettingsSection>

      <SettingsSection title={t('settings.help.garage61.title')}>
        <Note>{t('settings.help.garage61.description')}</Note>

        <ol className="space-y-1.5 text-sm text-slate-400">
          <Step n={1}>
            <Trans
              t={t}
              i18nKey="settings.help.garage61.step1"
              components={{ 1: <span className="mt-1 block text-slate-500" /> }}
            />
            <img
              src={garage61ExportMenu}
              alt={t('settings.help.garage61.screenshot.alt')}
              width={105}
              height={67}
              className="mt-2 max-w-full rounded border border-slate-700/60"
            />
          </Step>
          <Step n={2}>
            <Trans
              t={t}
              i18nKey="settings.help.garage61.step2"
              components={{ 1: <ImportButtonName /> }}
            />
          </Step>
        </ol>

        <Note>{t('settings.help.garage61.filenameNote')}</Note>

        <Note>
          <Trans
            t={t}
            i18nKey="settings.help.garage61.columnsNote"
            components={{
              1: <Mono />,
              2: <Mono />,
              3: <Mono />,
              4: <Mono />,
              5: <Mono />,
              6: <Mono />,
              7: <Mono />,
              8: <Mono />,
            }}
          />
        </Note>

        <Note>{t('settings.help.garage61.slotNote')}</Note>

        <a
          href="https://garage61.net/app/laps/"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white transition-colors cursor-pointer"
        >
          <ArrowSquareOutIcon size={13} />
          {t('settings.help.garage61.open')}
        </a>
      </SettingsSection>

      <SettingsSection title={t('settings.help.ibt.title')}>
        <Note>
          <Trans
            t={t}
            i18nKey="settings.help.ibt.description"
            components={{ 1: <Mono /> }}
          />
        </Note>

        <ol className="space-y-1.5 text-sm text-slate-400">
          <Step n={1}>{t('settings.help.ibt.step1')}</Step>
          <Step n={2}>
            <Trans
              t={t}
              i18nKey="settings.help.ibt.step2"
              components={{ 1: <ImportButtonName /> }}
            />
          </Step>
        </ol>

        <p className="flex items-center gap-2 text-sm text-slate-400">
          <FolderOpenIcon size={15} className="flex-none text-slate-500" />
          <Trans
            t={t}
            i18nKey="settings.help.ibt.folderNote"
            components={{ 1: <Mono /> }}
          />
        </p>

        <Note>{t('settings.help.ibt.slotNote')}</Note>

        <Note>{t('settings.help.ibt.sizeNote')}</Note>
      </SettingsSection>

      <SettingsSection title={t('settings.help.nothingAppears.title')}>
        <p className="flex gap-2 text-sm text-slate-400">
          <QuestionIcon size={15} className="mt-0.5 flex-none text-slate-500" />
          <span>{t('settings.help.nothingAppears.checkSetting')}</span>
        </p>

        <Note>{t('settings.help.nothingAppears.checkLap')}</Note>
      </SettingsSection>

      <SettingsSection title={t('settings.help.precision.title')}>
        <Note>{t('settings.help.precision.description')}</Note>

        <ul className="space-y-1.5 text-sm text-slate-400">
          <li>
            <span className="text-slate-300">
              {t('settings.help.precision.ownIRacing')}
            </span>
          </li>
          <li>
            <Trans
              t={t}
              i18nKey="settings.help.precision.ownLmu"
              components={{ 1: <span className="text-slate-300" /> }}
            />
          </li>
          <li>
            <Trans
              t={t}
              i18nKey="settings.help.precision.sessionBestLmu"
              components={{ 1: <span className="text-slate-300" /> }}
            />
          </li>
        </ul>

        <Note>{t('settings.help.precision.confidence')}</Note>

        <Note>{t('settings.help.precision.smallSteps')}</Note>
      </SettingsSection>

      <SettingsSection title={t('settings.help.limitations.title')}>
        <Topic title={t('settings.help.limitations.cornerNames.title')}>
          <Note>{t('settings.help.limitations.cornerNames.description')}</Note>
          <Note>{t('settings.help.limitations.cornerNames.perLayout')}</Note>
          <Note>{t('settings.help.limitations.cornerNames.numbered')}</Note>
          <Note>{t('settings.help.limitations.cornerNames.countdown')}</Note>
        </Topic>

        <Topic title={t('settings.help.limitations.stretched.title')}>
          <Note>{t('settings.help.limitations.stretched.description')}</Note>
        </Topic>

        <Topic title={t('settings.help.limitations.noClock.title')}>
          <Note>{t('settings.help.limitations.noClock.description')}</Note>
          <Note>{t('settings.help.limitations.noClock.pedals')}</Note>
        </Topic>

        <Topic title={t('settings.help.limitations.invalidated.title')}>
          <Note>{t('settings.help.limitations.invalidated.description')}</Note>
        </Topic>

        <Topic title={t('settings.help.limitations.replay.title')}>
          <Note>{t('settings.help.limitations.replay.description')}</Note>
        </Topic>

        <Topic title={t('settings.help.limitations.brakeZones.title')}>
          <Note>{t('settings.help.limitations.brakeZones.description')}</Note>
          <Note>{t('settings.help.limitations.brakeZones.tuning')}</Note>
        </Topic>
      </SettingsSection>
    </div>
  );
};
