import type { Session, SessionInfo, SessionResults } from '@irdashies/types';
import { demoLapPace } from './demoMotion';

export interface DemoResultsWorld {
  carLapCompleted: readonly number[];
  carLapDistPcts: readonly number[];
  carExpectedLapSecs: readonly number[];
  carClassIds: readonly number[];
}

export class DemoResults {
  readonly carLastLapTime: number[];
  readonly carBestLapTime: number[];
  readonly carBestLapNum: number[];
  private readonly carIdxs: number[];
  private readonly laps: number[] = [];
  private readonly crossedAt: number[] = [];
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
    const carCount = world.carLapCompleted.length;
    this.carLastLapTime = new Array<number>(carCount).fill(-1);
    this.carBestLapTime = new Array<number>(carCount).fill(-1);
    this.carBestLapNum = new Array<number>(carCount).fill(-1);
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
          ? sessionTime - pct * world.carExpectedLapSecs[carIdx]
          : Number.POSITIVE_INFINITY;
      if (pct >= 0) this.seedLapTimes(carIdx);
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
      if (Number.isFinite(lapTime)) this.recordLap(carIdx, completed, lapTime);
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

  private seedLapTimes(carIdx: number): void {
    const expected = this.world.carExpectedLapSecs[carIdx];
    for (let lap = 1; lap <= this.laps[carIdx]; lap += 1) {
      this.recordLap(carIdx, lap, expected / demoLapPace(carIdx, lap - 1));
    }
  }

  private recordLap(carIdx: number, lap: number, lapTime: number): void {
    this.carLastLapTime[carIdx] = lapTime;
    const best = this.carBestLapTime[carIdx];
    if (best < 0 || lapTime < best) {
      this.carBestLapTime[carIdx] = lapTime;
      this.carBestLapNum[carIdx] = lap;
    }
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
        FastestLap: Math.max(0, this.carBestLapNum[carIdx]),
        FastestTime: this.carBestLapTime[carIdx],
        LastTime: this.carLastLapTime[carIdx],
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
      .filter((carIdx) => this.carBestLapTime[carIdx] > 0)
      .sort((a, b) => this.carBestLapTime[a] - this.carBestLapTime[b])[0];
    this.fastest =
      fastestCar === undefined
        ? []
        : [
            {
              CarIdx: fastestCar,
              FastestLap: this.carBestLapNum[fastestCar],
              FastestTime: this.carBestLapTime[fastestCar],
            },
          ];
    this.cachedBase = undefined;
  }
}
