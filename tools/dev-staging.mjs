import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// Only forward the two public settings from this checkout. Never load a
// Supabase management token or GitHub client secret from the staging file.
const file = new URL('../.env.staging.local', import.meta.url);
const settings = parseEnv(readFileSync(file, 'utf8'));
const project = settings.IRDASHIES_DEV_PROJECT;
const key = settings.IRDASHIES_DEV_PUBLISHABLE_KEY;
if (
  !/^[a-z]{20}$/.test(project ?? '') ||
  project === process.env.COMMUNITY_PROJECT ||
  !/^sb_publishable_[\w-]+$/.test(key ?? '')
) {
  throw Error(
    'Expected a staging project and publishable key in .env.staging.local'
  );
}
const args = process.argv.slice(2);
if (args.some((arg) => arg !== '--fixture')) {
  throw Error('Usage: npm run dev:staging [-- --fixture]');
}
const result = spawnSync(
  process.execPath,
  [process.env.npm_execpath, 'start'],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      IRDASHIES_COMMUNITY: 'staging',
      IRDASHIES_DEV_PROJECT: project,
      IRDASHIES_DEV_PUBLISHABLE_KEY: key,
      IRDASHIES_STAGING_FIXTURE: args.includes('--fixture') ? '1' : '0',
    },
  }
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
