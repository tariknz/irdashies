import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PitStopModelFile, PitObservation } from '../src/types/pitStop';
import { median } from '../src/app/processors/pitStop/pitStopModel';

interface Group {
  observations: PitObservation[];
  lane: number[];
  stationary: number[];
  last: number;
}

function report(model: PitStopModelFile) {
  const groups = new Map<string, Group>();
  for (const samples of Object.values(model.transit)) {
    for (const s of samples) {
      const o = s.observation;
      if (
        !o ||
        s.source !== 'opponent' ||
        s.raceKind !== 'official' ||
        !s.referenceSeconds
      )
        continue;
      const key = [
        o.subSessionId,
        o.sessionNum,
        s.trackId,
        s.carClassId || 'car-' + s.carId,
      ].join('/');
      const g: Group = groups.get(key) ?? {
        observations: [],
        lane: [],
        stationary: [],
        last: 0,
      };
      g.last = Math.max(g.last, s.at);
      g.observations.push(o);
      g.lane.push(s.windowSeconds - s.referenceSeconds - s.stationarySeconds);
      g.stationary.push(s.stationarySeconds);
      groups.set(key, g);
    }
  }
  if (!groups.size) {
    console.log('No qualifying official stops recorded yet.');
    return;
  }
  const rows = [...groups]
    .sort((a, b) => b[1].last - a[1].last)
    .map(([key, g]) => {
      const [, , track, carClass] = key.split('/');
      const scored = g.observations.filter(
        (o) => o.predictedClass && o.classAfter
      );
      const gaps = scored
        .flatMap((o) => [o.aheadGapError, o.behindGapError])
        .filter((n): n is number => n !== undefined);
      const score = (matches: (o: PitObservation) => boolean, rows = scored) =>
        rows.length ? rows.filter(matches).length + '/' + rows.length : '-';
      return {
        track,
        class: carClass,
        cars: new Set(g.observations.map((o) => o.carIdx)).size,
        stops: g.observations.length,
        'lane loss (s)': median(g.lane)?.toFixed(2),
        'stopped (s)': median(g.stationary)?.toFixed(2),
        'entry position': score((o) => o.predictedClass === o.classAfter),
        'revised position': score(
          (o) => o.revisedClass === o.classAfter,
          scored.filter((o) => o.revisedClass !== undefined)
        ),
        'entry neighbours': score(
          (o) => o.aheadCorrect === true && o.behindCorrect === true
        ),
        'gap MAE (s)': gaps.length
          ? (
              gaps.reduce((sum, n) => sum + Math.abs(n), 0) / gaps.length
            ).toFixed(2)
          : '-',
      };
    });
  console.log(
    'One row per race and class, newest first. Times are medians. Gap errors use matched neighbours only.'
  );
  console.table(rows);
}

async function main() {
  const file =
    process.argv[2] ??
    join(process.env.APPDATA ?? '', 'irdashies', 'pitStopModel.json');
  const model = JSON.parse(await readFile(file, 'utf8'));
  if (!model?.transit || model.version !== 1)
    throw Error('Expected a pit stop model file');
  report(model);
}

void main().catch((error: NodeJS.ErrnoException) => {
  if (error.code === 'ENOENT' && !process.argv[2]) {
    console.log(
      'No local pit stop model yet. Watch a live official race with irDashies running.'
    );
    return;
  }
  console.error(error.message);
  process.exitCode = 1;
});
