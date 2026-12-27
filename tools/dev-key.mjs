import { createPrivateKey, createPublicKey } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { calculateJwkThumbprint, exportJWK, generateKeyPair } from 'jose';

// Only the public fingerprint is shared with the production administrator.
const file = new URL('../.env.community.local', import.meta.url);
let encoded;
try {
  encoded = parseEnv(await readFile(file, 'utf8')).IRDASHIES_DEV_KEY;
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  encoded = Buffer.from(JSON.stringify(await exportJWK(privateKey))).toString(
    'base64url'
  );
  await writeFile(file, 'IRDASHIES_DEV_KEY=' + encoded + '\n', {
    flag: 'wx',
    mode: 0o600,
  });
}
try {
  const key = createPrivateKey({
    key: JSON.parse(Buffer.from(encoded, 'base64url').toString()),
    format: 'jwk',
  });
  const pub = createPublicKey(key).export({ format: 'jwk' });
  if (pub.crv !== 'P-256') throw Error();
  console.log(
    'Public developer fingerprint',
    await calculateJwkThumbprint(pub)
  );
} catch {
  console.error('Invalid key in .env.community.local');
  process.exitCode = 1;
}
