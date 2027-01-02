import { isLmuQualifyingSession } from './mapSession';

/**
 * Whether the player is alone on track in a private qualifying.
 *
 * LMU keeps sending every other car's live position in one, and nothing in
 * shared memory says they are not really there. The session setting does, but
 * it keeps its value through the practice and the race of the same event, so
 * it counts in qualifying only. TinyPedal decides it the same way.
 *
 * Without a car of their own the player is watching, and sees everyone.
 */
export const lmuPrivateQualifying = (
  session: number,
  playerIdx: number,
  /** `LmuRest.privateQualifying`; undefined until LMU has answered. */
  setting: boolean | undefined
): boolean =>
  setting === true && playerIdx >= 0 && isLmuQualifyingSession(session);

/** What tells one event from the next. */
export interface LmuEventStage {
  trackName?: string;
  serverName?: string;
  gameMode?: number;
  /** `mSession`, which only goes up within an event. */
  session?: number;
}

/**
 * Whether a new session is a later one of the same event, which has the same
 * settings. Anything else, a restart included, can be another event with
 * others, so its settings are not known until LMU has answered again.
 */
export const isLaterInSameLmuEvent = (
  before: LmuEventStage | undefined,
  now: LmuEventStage
): boolean =>
  before !== undefined &&
  before.trackName === now.trackName &&
  before.serverName === now.serverName &&
  before.gameMode === now.gameMode &&
  (now.session ?? -1) > (before.session ?? -1);
