import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { aggregateTiming } from '../src/app/processors/pitStop/communityTiming';

// npm run pit:aggregate -- <private PostHog event export.json> [--write]
// Preview by default. Only the aggregate belongs in the repository.
async function main() {
  const [input, flag, ...extras] = process.argv.slice(2);
  if (!input || (flag && flag !== '--write') || extras.length)
    throw Error('Usage: npm run pit:aggregate -- <events.json> [--write]');
  const raw = JSON.parse(
    (await readFile(input, 'utf8')).replace(/^\uFEFF/, '')
  );
  const events: unknown = Array.isArray(raw) ? raw : raw?.results;
  if (!Array.isArray(events)) throw Error('Expected an array of timing events');
  if (raw?.next) throw Error('Export all pages before aggregating');
  const table = aggregateTiming(events);
  const output = JSON.stringify(table, null, 2) + '\n';
  if (!flag) {
    process.stdout.write(output);
    return;
  }
  if (!Object.keys(table).length)
    throw Error(
      'No timing groups reached consensus. Keeping the existing bundle.'
    );
  const file = resolve('src/app/processors/pitStop/communityBaselines.json');
  const temp = file + '.' + process.pid + '.tmp';
  try {
    await writeFile(temp, output, { flag: 'wx' });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
  console.log(
    'Wrote ' + Object.keys(table).length + ' community timing groups.'
  );
}

void main().catch((error: unknown) => {
  console.error(
    error instanceof SyntaxError ? 'Invalid timing export JSON' : error
  );
  process.exitCode = 1;
});
