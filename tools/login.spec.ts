import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadAssetEnvironment } from './login';

describe('asset login environment', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'irdashies-login-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it.each(['DOTENV_PATH', 'DOTENV_CONFIG_PATH'])(
    'loads a BOM-prefixed credential file from %s',
    async (key) => {
      const file = path.join(directory, 'credentials.env');
      await writeFile(file, '\uFEFFIRACING_USERNAME=driver\nAPP_SECRET=file');
      const env: NodeJS.ProcessEnv = { [key]: file, APP_SECRET: 'ambient' };
      await loadAssetEnvironment(env);
      expect(env.IRACING_USERNAME).toBe('driver');
      expect(env.APP_SECRET).toBe('ambient');
    }
  );

  it('allows an absent file when credentials come from the environment', async () => {
    const env = {
      DOTENV_PATH: path.join(directory, 'absent.env'),
      IRACING_USERNAME: 'driver',
    };
    await loadAssetEnvironment(env);
    expect(env.IRACING_USERNAME).toBe('driver');
  });
});
