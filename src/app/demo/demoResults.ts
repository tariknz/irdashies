import type { Session, SessionInfo, SessionResults } from '@irdashies/types';

export interface DemoResultsWorld {
  carLapCompleted: readonly number[];
  carLapDistPcts: readonly number[];
  carEstLapSecs: readonly number[];
  carClassIds: readonly number[];
}

export class DemoResults {
  private readonly carIdxs: number[];
  private readonly laps: number[] = [];
  private readonly crossedAt: number[] = [];
  private readonly lastTime: number[] = [];
  private readonly fastestTime: number[] = [];
  private readonly fastestLap: number[] = [];
  private readonly lapsLed: number[] = [];
  private readonly incidents: number[] = [];
  private results: SessionResults[] = [];
  private fastest: SessionInfo['ResultsFastestLap'] = [];
  private cachedBase: Session | undefined;
  private cachedSession: Session | undefined;

  constructor(
    private readonly world: DemoResultsWorld,
    session: Session,
    private readonly sessionNum: number,
    sessionTime: number
  ) {
    const recorded = new Map(
      (this.raceSession(session)?.ResultsPositions ?? []).map((result) => [
        result.CarIdx,
        result,
      ])
    );
    this.carIdxs = session.DriverInfo.Drivers.filter(
      (driver) => !driver.CarIsPaceCar && !driver.IsSpectator
    ).map((driver) => driver.CarIdx);
    for (const carIdx of this.carIdxs) {
      const pct = world.carLapDistPcts[carIdx] ?? -1;
      this.laps[carIdx] = Math.max(0, world.carLapCompleted[carIdx] ?? 0);
      this.crossedAt[carIdx] =
        pct >= 0
          ? sessionTime - pct * world.carEstLapSecs[carIdx]
          : Number.POSITIVE_INFINITY;
      this.lastTime[carIdx] = -1;
      this.fastestTime[carIdx] = -1;
      this.fastestLap[carIdx] = 0;
      this.lapsLed[carIdx] = 0;
      this.incidents[carIdx] = recorded.get(carIdx)?.Incidents ?? 0;
    }
    this.rank();
  }

  update(sessionTime: number): void {
    const crossed: number[] = [];
    for (const carIdx of this.carIdxs) {
      const completed = this.world.carLapCompleted[carIdx] ?? -1;
      if (completed <= this.laps[carIdx]) continue;
      const lapTime = sessionTime - this.crossedAt[carIdx];
      if (Number.isFinite(lapTime)) {
        this.lastTime[carIdx] = lapTime;
        if (
          this.fastestTime[carIdx] < 0 ||
          lapTime < this.fastestTime[carIdx]
        ) {
          this.fastestTime[carIdx] = lapTime;
          this.fastestLap[carIdx] = completed;
        }
      }
      this.laps[carIdx] = completed;
      this.crossedAt[carIdx] = sessionTime;
      crossed.push(carIdx);
    }
    if (!crossed.length) return;
    this.rank();
    const leader = this.results[0];
    if (leader && crossed.includes(leader.CarIdx)) {
      this.lapsLed[leader.CarIdx] += 1;
      leader.LapsLed = this.lapsLed[leader.CarIdx];
    }
  }

  apply(base: Session): Session {
    if (base === this.cachedBase && this.cachedSession) {
      return this.cachedSession;
    }
    const leaderLaps = this.results[0]?.LapsComplete ?? 0;
    const session: Session = {
      ...base,
      SessionInfo: {
        ...base.SessionInfo,
        Sessions: base.SessionInfo.Sessions.map((entry) =>
          entry.SessionNum === this.sessionNum
            ? {
                ...entry,
                ResultsPositions: this.results,
                ResultsFastestLap: this.fastest,
                ResultsLapsComplete: leaderLaps,
              }
            : entry
        ),
      },
    };
    this.cachedBase = base;
    this.cachedSession = session;
    return session;
  }

  private raceSession(session: Session) {
    return session.SessionInfo.Sessions.find(
      (entry) => entry.SessionNum === this.sessionNum
    );
  }

  private rank(): void {
    const order = [...this.carIdxs].sort(
      (a, b) =>
        this.laps[b] - this.laps[a] ||
        this.crossedAt[a] - this.crossedAt[b] ||
        a - b
    );
    const classCounts = new Map<number, number>();
    this.results = order.map((carIdx, index) => {
      const classId = this.world.carClassIds[carIdx];
      const classPosition = classCounts.get(classId) ?? 0;
      classCounts.set(classId, classPosition + 1);
      return {
        Position: index + 1,
        ClassPosition: classPosition,
        CarIdx: carIdx,
        Lap: this.laps[carIdx],
        Time: 0,
        FastestLap: this.fastestLap[carIdx],
        FastestTime: this.fastestTime[carIdx],
        LastTime: this.lastTime[carIdx],
        LapsLed: this.lapsLed[carIdx],
        LapsComplete: this.laps[carIdx],
        JokerLapsComplete: 0,
        LapsDriven: this.laps[carIdx],
        Incidents: this.incidents[carIdx],
        ReasonOutId: 0,
        ReasonOutStr: 'Running',
      };
    });
    const fastestCar = this.carIdxs
      .filter((carIdx) => this.fastestTime[carIdx] > 0)
      .sort((a, b) => this.fastestTime[a] - this.fastestTime[b])[0];
    this.fastest =
      fastestCar === undefined
        ? []
        : [
            {
              CarIdx: fastestCar,
              FastestLap: this.fastestLap[fastestCar],
              FastestTime: this.fastestTime[fastestCar],
            },
          ];
    this.cachedBase = undefined;
  }
}
