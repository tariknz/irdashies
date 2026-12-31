import { useEffect, useState } from 'react';
import type { LmuEstimatedRace } from '@irdashies/types';
import { useDashboard } from '@irdashies/context';
import { useDateLocale, useT } from '@irdashies/i18n';
import logger from '@irdashies/utils/logger';
import { ToggleSwitch } from '../components/ToggleSwitch';

const formatDate = (at: number, locale: string | undefined) =>
  new Date(at).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

const formatTime = (at: number, locale: string | undefined) =>
  new Date(at).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
  });

/**
 * The local player's recent LMU races, each with a switch marking it as an
 * Event Joker.
 *
 * LMU's results files carry no marker for a jokered race, so the estimator
 * cannot tell on its own; this is the manual list it reads instead. The
 * list comes from the local rating store over the dashboard bridge, and a
 * failure leaves the section absent rather than the Settings page broken.
 */
export const LmuJokerSettings = () => {
  const t = useT('settings');
  const locale = useDateLocale();
  const { bridge } = useDashboard();
  const [races, setRaces] = useState<LmuEstimatedRace[]>([]);
  const [saving, setSaving] = useState<number | null>(null);

  const load = bridge.getLmuEstimatedRaces;
  const save = bridge.setLmuEstimatedJoker;

  useEffect(() => {
    if (!load) return;
    let cancelled = false;
    load()
      .then((list) => {
        if (!cancelled) setRaces(list);
      })
      .catch((error) => {
        logger.error('Failed to load LMU races for joker settings:', error);
      });
    return () => {
      cancelled = true;
    };
  }, [load]);

  if (!load || !save) return null;

  const toggle = async (race: LmuEstimatedRace, joker: boolean) => {
    setSaving(race.at);
    try {
      await save(race.at, joker);
      setRaces((current) =>
        current.map((entry) =>
          entry.at === race.at ? { ...entry, joker } : entry
        )
      );
    } catch (error) {
      logger.error('Failed to save LMU joker toggle:', error);
    } finally {
      setSaving(null);
    }
  };

  return (
    <section className="space-y-4 rounded-lg border border-slate-700 bg-slate-800/40 p-4">
      <div>
        <h3 className="text-lg font-semibold text-slate-200">
          {t('general.lmuJokers.title')}
        </h3>
        <p className="mt-1 text-sm text-slate-400">
          {t('general.lmuJokers.description')}
        </p>
      </div>
      {races.length === 0 ? (
        <p className="text-sm text-slate-400">{t('general.lmuJokers.empty')}</p>
      ) : (
        <ul className="space-y-2">
          {races.map((race) => {
            const id = `lmu-joker-${race.at}`;
            const finish =
              race.classPosition !== undefined
                ? t('general.lmuJokers.position', {
                    position: race.classPosition,
                    size: race.classSize,
                  })
                : t('common:finish.dnf.short');
            return (
              <li
                key={race.at}
                className="flex items-center justify-between gap-4"
              >
                <span id={id} className="text-sm text-slate-300">
                  {t('general.lmuJokers.raceLabel', {
                    date: formatDate(race.at, locale),
                    time: formatTime(race.at, locale),
                    finish,
                    contacts: race.contacts,
                    points: Number(race.trackLimitPoints.toFixed(2)),
                  })}
                </span>
                <ToggleSwitch
                  enabled={race.joker}
                  disabled={saving === race.at}
                  onToggle={(checked) => void toggle(race, checked)}
                  ariaLabelledBy={id}
                  small
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
