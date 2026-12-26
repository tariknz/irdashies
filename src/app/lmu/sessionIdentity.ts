import { fnv1a32 } from './hash';

/**
 * A session id LMU does not provide.
 *
 * `mScoringInfo.mSession` is the session *type* -- 1 for practice, and so on
 * -- not an identifier. The mappers published it as both `SubSessionID` and
 * `SessionUniqueID`, so every practice session LMU has ever run reported the
 * same id, and two different sessions were indistinguishable.
 *
 * That broke session-change detection outright. Everything that decides a
 * session has changed by comparing ids -- race control, lap history, the
 * reference lap, the replay context, the standings processor's results
 * snapshot -- compared 1 against 1 and kept its state. Changing track left the
 * standings showing the grid from the track before, because as far as those
 * consumers were concerned nothing had happened. The renderer's lap tracer was
 * the exception, and only because it keys on the track id instead.
 *
 * Derived from track, session type and server, which is as close to identity
 * as LMU exposes:
 *
 * - **track** so a track change is a new session, which is the case that
 *   showed the bug;
 * - **type** so practice, qualifying and the race are each their own;
 * - **server** so two servers running the same event do not share stored lap
 *   history.
 *
 * The stamp alone repeats: a restarted race, the next practice on the same
 * track and tomorrow's practice all share it, and history stored under a
 * repeated id loads into the wrong session. `createLmuSessionIdentity` below
 * is what the bridge publishes. It mixes in the moment a session was first
 * seen, so an id never comes back, and it carries the id over a dropout or an
 * app restart when the clock shows the same session is still running.
 */

/** Just enough of either raw shape; both come from the addon's `read`. */
interface LmuSessionIdentitySource {
  trackName?: string;
  session?: number;
  serverName?: string;
}

/** Separates the parts, so neighbouring values cannot run together. */
const SEP = '\u0001';

export const lmuSessionUniqueId = (raw: LmuSessionIdentitySource): number => {
  const id = fnv1a32(
    `${raw.trackName ?? ''}${SEP}${raw.session ?? -1}${SEP}${raw.serverName ?? ''}`
  );
  // 0 is reserved: ReplayContextProcessor reads it as "no session named", the
  // convention iRacing's offline sessions set. A hash landing there is
  // vanishingly unlikely and would be baffling, so it is spent here.
  return id === 0 ? 1 : id;
};

/**
 * Why the id moved, for the caller to log. Null when it did not.
 *
 * - `stamp`: another track, session type or server, or the first one seen.
 * - `clock`: the session clock went backwards.
 * - `restart`: the session was over and is running again.
 * - `jump`: the clock moved further than real time allows, or the last reading
 *   is too old to belong to this session.
 * - `laps`: the player's completed laps went backwards in the same slot.
 * - `resumed`: not a new session. The id of one already seen, picked up again
 *   after a dropout or an app restart.
 * - `unnamed`: not a session either. The sim is running with no track, before
 *   any session was seen, and the frames need an id with a snapshot behind it.
 */
export type LmuSessionChange =
  'stamp' | 'clock' | 'restart' | 'jump' | 'laps' | 'resumed' | 'unnamed';

export interface LmuSessionIdentitySample {
  trackName?: string;
  session?: number;
  serverName?: string;
  /** Seconds into the session. Must not go backwards within one session. */
  currentET?: number;
  gamePhase?: number;
  /** The player's completed laps, or undefined when there is no player car. */
  playerLaps?: number;
  /**
   * The slot `playerLaps` was read from.
   *
   * A lap count only goes backwards within one car. A player who drops and
   * rejoins the same event comes back in another slot with that car's count,
   * often 0, and that is the same session, not a new one.
   */
  playerSlot?: number;
  /** The sim is reporting its EndSession event on this read. */
  sessionEnded?: boolean;
}

/** What has to survive a dropout or an app restart to recognise a session. */
export interface LmuSessionRecord {
  id: number;
  trackName: string;
  session: number;
  serverName: string;
  /** The session clock when it last moved, and the real time it did. */
  clock: number;
  movedAt: number;
  /** The real time it was last read, moving or not. */
  seenAt: number;
  /** The sim had called the session over. */
  over: boolean;
  /** The clock when the sim reported EndSession, or null. */
  endedAt: number | null;
}

export interface LmuSessionIdentity {
  /**
   * Takes a reading and returns the id, moving it if this is a new session.
   *
   * Called once per loop iteration by the bridge, which then hands the id to
   * both mappers -- so the frame and the snapshot cannot disagree about which
   * session they describe.
   */
  observe(sample: LmuSessionIdentitySample): number;
  /** The id as of the last observation. */
  current(): number;
  /** What the last observation changed, or null. Valid until the next one. */
  lastChange(): LmuSessionChange | null;
  /**
   * The sim reported EndSession and the clock has not moved on since. The id
   * stays, so the results do too until the next session loads.
   */
  ended(): boolean;
  /**
   * The sim has gone. The session is remembered, so coming back to it while
   * it is still running keeps its id.
   */
  reset(): void;
}

export interface LmuSessionIdentityOptions {
  /** Real time in milliseconds. */
  now?: () => number;
  /** The session seen before the app last closed. */
  previous?: LmuSessionRecord | null;
  /**
   * Called with a copy for the caller to store: at once for a new session or
   * one that ends, then every RECORD_INTERVAL_MS while it is being read.
   */
  onRecord?: (record: LmuSessionRecord) => void;
}

/**
 * How far the session clock may appear to go backwards before it counts.
 *
 * Scoring publishes at 5 Hz and the loop reads it at 125, so a repeated or
 * slightly stale read is ordinary. TinyPedal truncates to whole seconds and
 * compares with `<=`, which tolerates under a second; this is the same idea
 * with the tolerance stated rather than implied by a cast.
 */
export const CLOCK_TOLERANCE_SECONDS = 2;
/** How far the session clock may run ahead of real time. */
const AHEAD_TOLERANCE_SECONDS = 10;
/**
 * How long a session may go unread. Beyond it, only a clock that kept pace with
 * real time the whole way is taken for the same session.
 */
const STALE_AFTER_SECONDS = 15 * 60;
/**
 * A stored record need not be fresh: an older one pairs an older clock with an
 * older time, and the comparison holds for both.
 */
export const RECORD_INTERVAL_MS = 30_000;

const PHASE_SESSION_OVER = 8;
/** Reported while paused and while a session loads, so it says neither. */
const PHASE_PAUSED = 9;

export const createLmuSessionIdentity = ({
  now = Date.now,
  previous = null,
  onRecord,
}: LmuSessionIdentityOptions = {}): LmuSessionIdentity => {
  let last: LmuSessionRecord | null = previous ? { ...previous } : null;
  /** Whether `last` is the session being read, not one from before a gap. */
  let live = false;
  let laps: number | undefined;
  let lapsSlot: number | undefined;
  let recordedAt = Number.NEGATIVE_INFINITY;
  let id = 0;
  let change: LmuSessionChange | null = null;

  const boundary = (
    sample: LmuSessionIdentitySample,
    clock: number,
    at: number
  ): LmuSessionChange | null => {
    if (
      !last ||
      sample.trackName !== last.trackName ||
      (sample.session ?? -1) !== last.session ||
      // Blank while the sim is still filling it in, which is not a change.
      (sample.serverName &&
        last.serverName &&
        sample.serverName !== last.serverName)
    )
      return 'stamp';
    if (clock < last.clock - CLOCK_TOLERANCE_SECONDS) return 'clock';
    if (
      last.over &&
      sample.gamePhase !== undefined &&
      sample.gamePhase < PHASE_SESSION_OVER
    )
      return 'restart';
    const gap = Math.max(0, (at - last.movedAt) / 1000);
    const advance = clock - last.clock;
    if (advance > gap + AHEAD_TOLERANCE_SECONDS) return 'jump';
    // A pause picks up where it stopped, however long it lasted, as long as
    // the session was being read. The clock can have run on only while nobody
    // read it, and a long time unread proves nothing.
    const unread = live ? 0 : Math.max(0, (at - last.seenAt) / 1000);
    const carriedOn =
      unread <= STALE_AFTER_SECONDS &&
      advance <= unread + AHEAD_TOLERANCE_SECONDS;
    if (
      gap > STALE_AFTER_SECONDS &&
      gap - advance > AHEAD_TOLERANCE_SECONDS &&
      !carriedOn
    )
      return 'jump';
    if (
      live &&
      laps !== undefined &&
      sample.playerLaps !== undefined &&
      sample.playerLaps >= 0 &&
      sample.playerSlot === lapsSlot &&
      sample.playerLaps < laps
    )
      return 'laps';
    return null;
  };

  const newId = (sample: LmuSessionIdentitySample, at: number): number => {
    let next: number;
    let salt = 0;
    // 0 is reserved, see lmuSessionUniqueId.
    do {
      next = fnv1a32(
        `${sample.trackName ?? ''}${SEP}${sample.session ?? -1}` +
          `${SEP}${sample.serverName ?? ''}${SEP}${Math.round(at)}${SEP}${salt}`
      );
      salt += 1;
    } while (next === 0 || next === id || next === last?.id);
    return next;
  };

  const record = (at: number) => {
    if (!last) return;
    recordedAt = at;
    onRecord?.({ ...last });
  };

  return {
    observe(sample) {
      change = null;
      const at = now();
      // Between sessions the sim can publish no track. That names no session,
      // so the one before it stands until another is named.
      if (!sample.trackName) {
        if (id === 0) {
          id = newId(sample, at);
          change = 'unnamed';
        }
        return id;
      }
      const clock =
        typeof sample.currentET === 'number' &&
        Number.isFinite(sample.currentET)
          ? sample.currentET
          : (last?.clock ?? 0);

      const reason = boundary(sample, clock, at);
      if (!last || reason) {
        id = newId(sample, at);
        last = {
          id,
          trackName: sample.trackName,
          session: sample.session ?? -1,
          serverName: sample.serverName ?? '',
          clock,
          movedAt: at,
          seenAt: at,
          over: false,
          endedAt: null,
        };
        change = reason ?? 'stamp';
        laps = undefined;
        lapsSlot = undefined;
        recordedAt = Number.NEGATIVE_INFINITY;
      } else if (!live) {
        id = last.id;
        change = 'resumed';
      }
      live = true;

      if (clock !== last.clock) {
        last.clock = clock;
        last.movedAt = at;
      }
      last.seenAt = at;
      if (sample.serverName) last.serverName = sample.serverName;
      const wasOver = last.over;
      if (sample.gamePhase !== undefined && sample.gamePhase !== PHASE_PAUSED)
        last.over = sample.gamePhase === PHASE_SESSION_OVER;
      if (sample.playerLaps !== undefined && sample.playerLaps >= 0) {
        laps = sample.playerLaps;
        lapsSlot = sample.playerSlot;
      }
      const wasEndedAt = last.endedAt;
      if (sample.sessionEnded) last.endedAt = clock;
      // Leaving a session ends it too. Back in it, the clock runs on.
      else if (
        last.endedAt !== null &&
        clock > last.endedAt + CLOCK_TOLERANCE_SECONDS
      )
        last.endedAt = null;

      if (
        last.over !== wasOver ||
        last.endedAt !== wasEndedAt ||
        at - recordedAt >= RECORD_INTERVAL_MS
      )
        record(at);
      return id;
    },

    current() {
      return id;
    },

    lastChange() {
      return change;
    },

    ended() {
      return live && last !== null && last.endedAt !== null;
    },

    reset() {
      live = false;
      laps = undefined;
      lapsSlot = undefined;
      id = 0;
      change = null;
    },
  };
};
