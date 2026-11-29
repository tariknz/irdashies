import fs from 'fs';
import { readTrackDrawings } from './track-drawings';
import { getBrokenTrackInfo } from '../src/frontend/domain/track/tracks/brokenTracks';

interface TrackInfo {
  track_id: number;
  track_name: string;
  config_name: string;
}

interface AnalysisResult {
  total: number;
  working: number;
  broken: number;
  missingStartFinish: number;
  missingActive: number;
  missingBoth: number;
  explicitlyBroken: number;
}

export const analyzeTracks = async (): Promise<void> => {
  const tracksData = await readTrackDrawings();

  const trackInfo: TrackInfo[] = JSON.parse(
    fs.readFileSync('./asset-data/track-info.json', 'utf8')
  );

  const trackIdToName: Record<number, string> = {};
  trackInfo.forEach((track) => {
    trackIdToName[track.track_id] = track.track_name;
  });

  const issueCounts = new Map<string, number>();
  const analysis: AnalysisResult = {
    total: 0,
    working: 0,
    broken: 0,
    missingStartFinish: 0,
    missingActive: 0,
    missingBoth: 0,
    explicitlyBroken: 0,
  };

  Object.entries(tracksData).forEach(([trackId, trackData]) => {
    analysis.total++;

    const id = parseInt(trackId);
    const trackName = trackIdToName[id] || `Track ${id}`;

    const problem = getBrokenTrackInfo(id);
    if (problem) {
      issueCounts.set(problem.issue, (issueCounts.get(problem.issue) ?? 0) + 1);
      analysis.explicitlyBroken++;
      analysis.broken++;
      return;
    }

    const hasStartFinish = trackData?.startFinish?.point;
    const hasActive = trackData?.active?.inside;

    if (!hasStartFinish && !hasActive) {
      analysis.missingBoth++;
      analysis.broken++;
      console.log(
        `Track ${id} (${trackName}): Missing both startFinish and active`
      );
    } else if (!hasStartFinish) {
      analysis.missingStartFinish++;
      analysis.broken++;
      console.log(`Track ${id} (${trackName}): Missing startFinish point`);
    } else if (!hasActive) {
      analysis.missingActive++;
      analysis.broken++;
      console.log(`Track ${id} (${trackName}): Missing active path`);
    } else {
      analysis.working++;
    }
  });

  console.log('\n=== TRACK ANALYSIS SUMMARY ===\n');

  console.log('| Category | Count | Percentage |');
  console.log('|----------|-------|------------|');
  console.log(`| **Total Tracks** | ${analysis.total} | 100% |`);
  console.log(
    `| **Working Tracks** | ${analysis.working} | ${((analysis.working / analysis.total) * 100).toFixed(1)}% |`
  );
  console.log(
    `| **Broken Tracks** | ${analysis.broken} | ${((analysis.broken / analysis.total) * 100).toFixed(1)}% |`
  );
  console.log('| | | |');
  console.log('| **Breakdown of Broken Tracks:** | | |');
  console.log(
    `| - Explicitly marked as broken | ${analysis.explicitlyBroken} | ${((analysis.explicitlyBroken / analysis.total) * 100).toFixed(1)}% |`
  );
  console.log(
    `| - Missing startFinish point | ${analysis.missingStartFinish} | ${((analysis.missingStartFinish / analysis.total) * 100).toFixed(1)}% |`
  );
  console.log(
    `| - Missing active path | ${analysis.missingActive} | ${((analysis.missingActive / analysis.total) * 100).toFixed(1)}% |`
  );
  console.log(
    `| - Missing both | ${analysis.missingBoth} | ${((analysis.missingBoth / analysis.total) * 100).toFixed(1)}% |`
  );

  console.log('\n=== BROKEN TRACKS BY ISSUE TYPE ===\n');

  console.log('| Issue Type | Count | Percentage of Broken |');
  console.log('|------------|-------|---------------------|');
  for (const [issue, count] of issueCounts) {
    console.log(
      `| ${issue} | ${count} | ${((count / analysis.broken) * 100).toFixed(1)}% |`
    );
  }

  console.log('\n=== DETAILED BREAKDOWN ===\n');
  console.log(`Total tracks analyzed: ${analysis.total}`);
  console.log(
    `Working tracks: ${analysis.working} (${((analysis.working / analysis.total) * 100).toFixed(1)}%)`
  );
  console.log(
    `Broken tracks: ${analysis.broken} (${((analysis.broken / analysis.total) * 100).toFixed(1)}%)`
  );
  console.log(`  - Explicitly broken: ${analysis.explicitlyBroken}`);
  console.log(`  - Missing startFinish: ${analysis.missingStartFinish}`);
  console.log(`  - Missing active path: ${analysis.missingActive}`);
  console.log(`  - Missing both: ${analysis.missingBoth}`);
};
