import type { Session } from '@irdashies/types';

const simSessions = new WeakMap<Session, Session>();

export const rememberSimSession = (league: Session, sim: Session) => {
  if (league !== sim) simSessions.set(league, sim);
};

export const simSessionOf = <T extends Session | undefined | null>(
  session: T
): T => (session ? ((simSessions.get(session) as T) ?? session) : session);
