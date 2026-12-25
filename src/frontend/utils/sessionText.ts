import type { Translate } from '@irdashies/i18n';
import { simValueKey } from '../../locales/valueKey';

/** iRacing numbers its heats: `HEAT 1`, `HEAT 2`. */
const HEAT = /^HEAT (\d+)$/;

/**
 * A session's type (`Lone Qualify`) or name (`QUALIFY`) from the simulator, in
 * the language of `t`. The names are in capitals and stay so. One this build
 * does not know, such as a name a host typed in, is shown as received. Keep
 * comparing the simulator's own value.
 */
export const sessionText = (session: string, t: Translate): string => {
  const heat = HEAT.exec(session);
  if (heat) return t('common:sessionName.heat', { number: heat[1] });
  const key = simValueKey(session);
  // That key is for a numbered heat; it would print its number unfilled.
  if (key === 'heat') return session;
  return session === session.toUpperCase()
    ? t(`common:sessionName.${key}`, { defaultValue: session })
    : t(`common:sessionType.${key}`, { defaultValue: session });
};
