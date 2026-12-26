import { writeFile } from 'node:fs/promises';
import { buildCatalogue, summaryQuery } from './pit-timing/catalogue';

async function main() {
  const key = process.env.PIT_TIMING_POSTHOG_KEY;
  const output = process.argv[2];
  if (!key || !output) throw Error('Missing configuration');
  const response = await fetch(
    'https://eu.posthog.com/api/projects/112788/query/',
    {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(90000),
      headers: {
        Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query: { kind: 'HogQLQuery', query: summaryQuery },
        refresh: 'force_blocking',
      }),
    }
  );
  if (!response.ok) {
    console.error('Timing query returned HTTP ' + response.status);
    process.exitCode = 1;
    return;
  }
  const catalogue = buildCatalogue(await response.json());
  if (catalogue) await writeFile(output, catalogue, { flag: 'wx' });
  else console.log('No consensus yet. Keeping the current catalogue.');
}

void main().catch(() => {
  // Parsing errors can contain private data. Never print the response.
  console.error('Could not build a complete pit timing catalogue.');
  process.exitCode = 1;
});
