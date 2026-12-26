import type {
  PitRejoinTraffic,
  PitStopEstimateSnapshot,
  PitStopReport,
  Session,
  Telemetry,
} from '@irdashies/types';

interface Order {
  position: number;
  ahead: number | null;
  behind: number | null;
}

interface Sample {
  time: number;
  distance: number;
}
export interface RejoinResult {
  track: string;
  lap: number | null;
  excluded: string[];
  actual?: Order;
  lookback?: Order;
  entry?: Order;
  displayed?: Order;
  liveChanges: number;
  displayChanges: number;
}

// A JRT-style counterfactual, not output from JRT. Use the identical pit loss
// and pre-entry field, moving only the player back along their recorded path.
// Normalise neighbours to class race order for comparison with the fuel widget.
export function lookbackOrder(
  history: readonly Sample[],
  target: number,
  player: number,
  field: ReadonlyMap<number, number>
): Order | undefined {
  let i = history.length - 1;
  while (i >= 0 && history[i].time > target) i--;
  if (i < 0) return;
  const a = history[i],
    b = history[i + 1];
  let distance = a.distance;
  if (target > a.time) {
    if (!b || b.time - a.time > 0.5 || Math.abs(b.distance - a.distance) > 0.1)
      return;
    distance +=
      ((b.distance - a.distance) * (target - a.time)) / (b.time - a.time);
  }
  let position = 1,
    ahead = null,
    behind = null,
    upper = Infinity,
    lower = -Infinity;
  for (const [idx, d] of field) {
    if (idx === player) continue;
    if (d > distance || (d === distance && idx > player)) {
      position++;
      if (d < upper) {
        upper = d;
        ahead = idx;
      }
    } else if (d > lower) {
      lower = d;
      behind = idx;
    }
  }
  return { position, ahead, behind };
}

const order = (p?: PitRejoinTraffic): Order | undefined =>
  p?.position && p.classTraffic
    ? {
        position: p.position.classAfter,
        ahead: p.classTraffic.ahead,
        behind: p.classTraffic.behind,
      }
    : undefined;

const samePair = (a: Order, b: Order) =>
  a.ahead === b.ahead && a.behind === b.behind;
const changed = (a: Order | undefined, b: Order | undefined) =>
  a && b && (a.position !== b.position || !samePair(a, b)) ? 1 : 0;

export class RejoinEval {
  readonly results: RejoinResult[] = [];
  private history: Sample[] = [];
  private field = new Map<number, number>();
  private last?: PitStopEstimateSnapshot;
  private pending?: Omit<
    RejoinResult,
    'track' | 'lap' | 'excluded' | 'actual'
  > & { live?: Order };
  private scope = '';
  private time = -Infinity;

  reset() {
    this.history = [];
    this.field.clear();
    this.last = undefined;
    this.pending = undefined;
    this.time = -Infinity;
  }

  // Call immediately after the production processor, at its own cadence.
  observe(
    session: Session,
    frame: Telemetry,
    snapshot: PitStopEstimateSnapshot
  ) {
    const time = Number(frame.SessionTime.value[0]),
      info = session.DriverInfo,
      player = info.DriverCarIdx;
    const scope = [
      session.WeekendInfo.SubSessionID,
      frame.SessionNum.value[0],
      player,
    ].join('/');
    if (this.scope !== scope || time < this.time || time - this.time > 1)
      this.reset();
    this.scope = scope;
    if (time <= this.time) return;
    this.time = time;
    const pct = frame.CarIdxLapDistPct.value,
      lap = frame.CarIdxLapCompleted.value;
    if (player < 0 || !(pct[player] >= 0) || !(lap[player] >= 0)) return;
    if (snapshot.inStop && frame.CarIdxOnPitRoad.value[player]) {
      const live = order(snapshot),
        displayed = order(snapshot.fuelTraffic ?? snapshot);
      if (!this.pending) {
        const loss = this.last?.lossSeconds;
        const last = this.history.at(-1);
        this.pending = {
          entry: order(this.last),
          lookback:
            last && loss != null
              ? lookbackOrder(
                  this.history,
                  last.time - loss,
                  player,
                  this.field
                )
              : undefined,
          liveChanges: 0,
          displayChanges: 0,
        };
      }
      const p = this.pending;
      p.liveChanges += changed(p.live, live);
      p.displayChanges += changed(p.displayed, displayed);
      p.live = live;
      p.displayed = displayed;
    } else if (!frame.CarIdxOnPitRoad.value[player] && !snapshot.inStop) {
      this.pending = undefined;
      this.last = snapshot;
      this.field.clear();
      const cls = info.Drivers.find((d) => d.CarIdx === player)?.CarClassID;
      for (const driver of info.Drivers) {
        const i = driver.CarIdx;
        if (
          driver.CarClassID === cls &&
          !driver.IsSpectator &&
          !driver.CarIsPaceCar &&
          lap[i] >= 0 &&
          pct[i] >= 0 &&
          frame.CarIdxTrackSurface.value[i] !== -1
        )
          this.field.set(i, lap[i] + pct[i]);
      }
    }
    this.history.push({ time, distance: lap[player] + pct[player] });
    if (this.history.length > 3600) this.history.splice(0, 600);
  }

  // Called by the processor's report callback at the post-exit checkpoint.
  finish(r: PitStopReport) {
    const p = this.pending,
      v = r.validation;
    this.pending = undefined;
    const pair = v?.actualClassTraffic;
    const actual =
      v?.actualClassPosition && pair
        ? {
            position: v.actualClassPosition,
            ahead: pair.ahead,
            behind: pair.behind,
          }
        : undefined;
    const excluded: string[] = [...r.taintReasons];
    if (!actual || !p?.entry || !p.displayed)
      excluded.push('missing race order');
    if (!p?.lookback) excluded.push('missing lookback');
    this.results.push({
      track: v?.layout ?? String(r.trackId),
      lap: r.lap ?? null,
      excluded,
      actual,
      entry: p?.entry,
      displayed: p?.displayed,
      lookback: p?.lookback,
      liveChanges: p?.liveChanges ?? 0,
      displayChanges: p?.displayChanges ?? 0,
    });
  }
}

export function summariseRejoins(results: readonly RejoinResult[]) {
  const paired = results.filter(
    (r): r is Required<RejoinResult> =>
      !r.excluded.length &&
      !!r.actual &&
      !!r.entry &&
      !!r.displayed &&
      !!r.lookback
  );
  return (['lookback', 'entry', 'displayed'] as const).map((method) => {
    let exact = 0,
      withinOne = 0,
      pairs = 0,
      totalError = 0;
    for (const r of paired) {
      const actual = r.actual,
        p = r[method];
      const error = Math.abs(p.position - actual.position);
      totalError += error;
      if (error === 0) exact++;
      if (error <= 1) withinOne++;
      if (samePair(p, actual)) pairs++;
    }
    return {
      method,
      stops: paired.length,
      exact,
      withinOne,
      pairs,
      meanError: paired.length ? totalError / paired.length : null,
    };
  });
}
