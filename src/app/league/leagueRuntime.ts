import { fillMissingCarClasses } from './carClassCatalog';
import { rememberSimSession } from './simSession';
import {
  activeLeague,
  type LeagueSettings,
  type Session,
  type Telemetry,
} from '@irdashies/types';
import {
  applyLeagueToSession,
  compileLeague,
  LeagueFrameRewriter,
  type CompiledLeague,
} from './leagueEngine';

let compiled: CompiledLeague | null = null;
let compiledSource: string | null = null;
let version = 0;
const listeners = new Set<() => void>();

export const setLeagueSettings = (settings: LeagueSettings) => {
  const league = activeLeague(settings);
  // Without the league's name, which changes nothing a session shows: typing
  // a league name must not republish the session to every overlay. The id
  // stays, as the class keys pit stops record are made from it.
  const source = league ? JSON.stringify({ ...league, name: '' }) : null;
  if (source === compiledSource) return;
  compiledSource = source;
  compiled = league ? compileLeague(league) : null;
  version += 1;
  for (const listener of [...listeners]) listener();
};

export interface LeagueAdapter {
  session(raw: Session): Session;
  frame(telemetry: Telemetry): void;
  /**
   * Forgets the last session and its frame plan. Call when the source
   * disconnects: the plan is keyed by CarIdx, and the next session's cars
   * would otherwise be reclassed or hidden by the old one until it arrives.
   */
  reset(): void;
  onChange(callback: () => void): () => void;
}

export interface LeagueAdapterOptions {
  /**
   * Fill car class names a saved iRacing replay blanks from iRacing's class
   * catalog before the league rules run. iRacing class ids only: LMU's
   * classes are its own.
   */
  fillCarClasses?: boolean;
}

export const createLeagueAdapter = ({
  fillCarClasses = false,
}: LeagueAdapterOptions = {}): LeagueAdapter => {
  const rewriter = new LeagueFrameRewriter();
  let lastRaw: Session | null = null;
  let lastVersion = -1;
  let lastResult: Session | null = null;
  return {
    session(raw) {
      if (raw === lastRaw && lastVersion === version && lastResult)
        return lastResult;
      lastRaw = raw;
      lastVersion = version;
      if (!compiled) {
        rewriter.setPlan(null);
        lastResult = raw;
        return raw;
      }
      const sim = fillCarClasses ? fillMissingCarClasses(raw) : raw;
      const result = applyLeagueToSession(sim, compiled);
      rememberSimSession(result.session, sim);
      rewriter.setPlan(result.plan);
      lastResult = result.session;
      return result.session;
    },
    frame(telemetry) {
      rewriter.apply(telemetry);
    },
    reset() {
      lastRaw = null;
      lastVersion = -1;
      lastResult = null;
      rewriter.setPlan(null);
    },
    onChange(callback) {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
  };
};
