import { readFile } from 'node:fs/promises';
import { aggregateTiming } from '../src/app/processors/pitStop/communityTiming';

// Input is a JSON array of pit_timing_summary events, oldest first.
async function main() {
  const events = JSON.parse(await readFile(process.argv[2], 'utf8'));
  if (!Array.isArray(events)) throw Error('Expected an array of timing events');
  console.log(JSON.stringify(aggregateTiming(events), null, 2));
}
void main();
