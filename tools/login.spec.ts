import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadAssetEnvironment, login } from './login';

describe('asset login environment', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'irdashies-login-'));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await rm(directory, { recursive: true, force: true });
  });

  it('loads credentials before requesting an asset token', async () => {
    const file = path.join(directory, 'credentials.env');
    const credentials = {
      IRACING_USERNAME: 'driver',
      IRACING_PASSWORD: 'test-password',
      APP_SECRET: 'test-secret',
    };
    await writeFile(
      file,
      Object.entries(credentials)
        .map(([key, value]) => `${key}=${value}`)
        .join('\n')
    );
    for (const key of Object.keys(credentials)) vi.stubEnv(key, undefined);
    vi.stubEnv('DOTENV_PATH', file);
    vi.spyOn(process, 'cwd').mockReturnValue(directory);
    vi.stubGlobal('fetch', () => {
      for (const [key, value] of Object.entries(credentials)) {
        expect(process.env[key]).toBe(value);
      }
      return Response.json({ access_token: 'test-token', expires_in: 60 });
    });

    await expect(login()).resolves.toBe('test-token');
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
