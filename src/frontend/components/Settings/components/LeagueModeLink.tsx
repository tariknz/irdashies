import { Link } from 'react-router-dom';
import { activeLeague } from '@irdashies/types';
import { useLeagueSettings } from '@irdashies/context';
import { LEAGUE_SETTINGS_PAGE } from '../menuItems';

export const LeagueModeLink = () => {
  const league = activeLeague(useLeagueSettings());
  if (!league) return null;
  const name = league.name.trim() || 'Untitled league';
  return (
    <Link
      to={LEAGUE_SETTINGS_PAGE}
      title={`League mode: ${name}`}
      className="flex min-w-0 items-center rounded-md bg-accent-600 px-2.5 py-1 text-xs font-semibold text-on-accent transition-colors hover:bg-accent-700 [-webkit-app-region:no-drag]"
    >
      <span className="truncate">League mode: {name}</span>
    </Link>
  );
};
