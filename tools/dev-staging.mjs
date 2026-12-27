import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { calculateJwkThumbprint, exportJWK, generateKeyPair } from 'jose';

// Keep the private signing key out of the environment inherited by child processes.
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
if (args.length === 1 && args[0] === '--init') {
  let encoded = settings.IRDASHIES_DEV_KEY;
  if (!encoded) {
    const { privateKey } = await generateKeyPair('ES256', {
      extractable: true,
    });
    encoded = Buffer.from(JSON.stringify(await exportJWK(privateKey))).toString(
      'base64url'
    );
    appendFileSync(file, '\nIRDASHIES_DEV_KEY=' + encoded + '\n');
  }
  let jwk;
  try {
    jwk = JSON.parse(Buffer.from(encoded, 'base64url').toString());
  } catch {
    throw Error('Invalid staging developer key');
  }
  console.log('Public staging fingerprint', await calculateJwkThumbprint(jwk));
  process.exit(0);
}
if (args.some((arg) => arg !== '--fixture')) {
  throw Error('Usage: npm run dev:staging [-- --init | --fixture]');
}
if (
  !settings.IRDASHIES_DEV_KEY ||
  !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(
    settings.IRDASHIES_DEV_ID ?? ''
  )
) {
  throw Error(
    'Run npm run dev:staging -- --init and register the public fingerprint first.'
  );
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
      IRDASHIES_DEV_ID: settings.IRDASHIES_DEV_ID,
      IRDASHIES_DEV_PUBLISHABLE_KEY: key,
      IRDASHIES_STAGING_FIXTURE: args.includes('--fixture') ? '1' : '0',
    },
  }
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
