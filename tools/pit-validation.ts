import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import type { PitStopReport } from '../src/types/pitStop';

const seconds = (n: number | null | undefined) =>
  n == null ? '—' : n.toFixed(2);
const error = (
  guess: number | null | undefined,
  truth: number | null | undefined
) => (guess == null || truth == null ? '—' : seconds(guess - truth));
function score(r: PitStopReport) {
  const v = r.validation;
  const p = r.predicted;
  const hasTraffic = [
    r.predictedAheadCarIdx,
    r.predictedBehindCarIdx,
    r.actualAheadCarIdx,
    r.actualBehindCarIdx,
  ].some((i) => i != null);
  const right =
    r.predictedAheadCarIdx === r.actualAheadCarIdx &&
    r.predictedBehindCarIdx === r.actualBehindCarIdx;
  return {
    track: v?.layout || r.trackId,
    lap: r.lap,
    classFrom: v?.position?.classBefore,
    predictedClass: v?.position?.classAfter,
    actualClass: v?.actualClassPosition,
    overallFrom: v?.position?.overallBefore,
    predictedOverall: v?.position?.overallAfter,
    actualOverall: v?.actualOverallPosition,
    fuel: seconds(r.actualFuelLitres),
    tyreRequests: r.actualTyres,
    reference: v?.reference ?? '—',
    source: p?.laneSource ?? '—',
    predicted: seconds(p?.lossSeconds),
    observed: seconds(r.actualLossSeconds),
    error: error(p?.lossSeconds, r.actualLossSeconds),
    coldLaneError: error(v?.coldLane, v?.laneLoss),
    laneError: error(p?.laneSeconds, v?.laneLoss),
    serviceError: error(p?.serviceSeconds, r.actualStationarySeconds),
    neighbours: !p || !hasTraffic ? '—' : right ? 'match' : 'miss',
    aheadError: right
      ? error(p && r.predictedAheadGapSeconds, r.actualAheadGapSeconds)
      : '—',
    behindError: right
      ? error(p && r.predictedBehindGapSeconds, r.actualBehindGapSeconds)
      : '—',
    note:
      r.taintReasons.join(', ') ||
      (v?.peakRepair
        ? 'repair'
        : r.actualLossSeconds == null
          ? 'need clean lap'
          : !p
            ? 'learning'
            : v?.trafficUncertain
              ? 'close call'
              : ''),
  };
}

async function reports(path: string) {
  const lines = (
    await readFile(path, 'utf8').catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return '';
      throw e;
    })
  )
    .trim()
    .split('\n');
  return lines.flatMap((line) => {
    try {
      const row = JSON.parse(line);
      return row?.validation && Array.isArray(row.taintReasons)
        ? [row as PitStopReport]
        : [];
    } catch {
      return [];
    }
  });
}

async function main() {
  const file =
    process.argv[2] ??
    join(process.env.APPDATA ?? '', 'irdashies', 'pitStopReports.jsonl');
  console.log(
    'Pit stop validation • seconds • positive error means prediction was too long'
  );
  if (process.argv[2] || process.env.npm_lifecycle_event === 'pit:results') {
    const rows = await reports(file);
    if (rows.length) {
      const results = rows.map(score);
      console.table(results, [
        'track',
        'lap',
        'predicted',
        'observed',
        'error',
        'classFrom',
        'predictedClass',
        'actualClass',
        'neighbours',
        'note',
      ]);
      console.table(results, [
        'track',
        'lap',
        'fuel',
        'tyreRequests',
        'reference',
        'source',
        'overallFrom',
        'predictedOverall',
        'actualOverall',
        'coldLaneError',
        'laneError',
        'serviceError',
        'aheadError',
        'behindError',
      ]);
    } else
      console.log(
        'Waiting for a completed stop. Drive at least 500 m beyond pit exit.'
      );
    return;
  }
  if (!process.env.npm_execpath) throw Error('Run npm run pit:validate');
  console.log(
    'Drive two clean laps. Pit for fuel and drive 500 m past pit exit. Results are saved automatically.'
  );
  let since = Date.now();
  const refresh = async () => {
    const fresh = (await reports(file)).filter((r) => r.at >= since);
    if (!fresh.length) return;
    since = Math.max(...fresh.map((r) => r.at)) + 1;
    for (const r of fresh) {
      const s = score(r);
      console.log(
        `[STOP SAVED] ${s.track} • lap ${s.lap} • predicted ${s.predicted}s • measured ${s.observed}s • ${s.note || 'clean'}`
      );
    }
  };
  const child = spawn(
    process.execPath,
    [process.env.npm_execpath, 'run', 'start'],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        IRDASHIES_SHARE_PIT_TIMINGS: '0',
        IRDASHIES_VALIDATE_PITS: '1',
        IRDASHIES_SIM: 'iracing',
      },
    }
  );
  const timer = setInterval(
    () =>
      void refresh().catch(() => console.warn('Waiting for pit report file')),
    3000
  );
  child.on('close', async (code) => {
    clearInterval(timer);
    await refresh();
    process.exitCode = code ?? 1;
  });
}
void main();
