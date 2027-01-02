import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { activeLeague } from '@irdashies/types';
import { connectLeagueBridge, useLeagueStore } from '@irdashies/context';
import { LEAGUE_SETTINGS_PAGE } from '../menuItems';
import { useT } from '@irdashies/i18n';

export const LeagueModeLink = () => {
  const t = useT('settings');
  useEffect(() => connectLeagueBridge(), []);
  // The name only: the settings change with every saved league edit, and the
  // header need not render for those.
  const name = useLeagueStore((state) => {
    const league = activeLeague(state.settings);
    return league ? league.name.trim() || t('league.untitledLeague') : null;
  });
  if (name === null) return null;
  return (
    <Link
      to={LEAGUE_SETTINGS_PAGE}
      title={t('league.leagueModeActive', { name })}
      className="flex min-w-0 items-center rounded-md bg-accent-600 px-2.5 py-1 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-700 [-webkit-app-region:no-drag]"
    >
      <span className="truncate">{t('league.leagueModeActive', { name })}</span>
    </Link>
  );
};
