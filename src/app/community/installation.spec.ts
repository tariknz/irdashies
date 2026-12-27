import { it, vi, expect, afterEach } from 'vitest';
import { createHash } from 'node:crypto';
import { decodeProtectedHeader, importJWK, jwtVerify } from 'jose';
import { Installation, type Credentials } from './installation';

function setup(
  github?: () => Promise<{ auth_code: string; code_verifier: string }>
) {
  let state: Credentials | undefined;
  const vault = {
    load: async () => structuredClone(state),
    save: async (value: Credentials) => {
      state = structuredClone(value);
    },
  };
  const config = {
    base: 'https://example.test',
    release: 'e'.repeat(64),
    publishableKey: 'sb_publishable_test',
    github,
  };
  const client = () => new Installation(config, vault);
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  return { client, vault, request, config };
}
const ok = () => new Response(null, { status: 204 });
const auth = (n = 1) =>
  Response.json({
    access_token: 'token' + n,
    refresh_token: 'refresh' + n,
    expires_in: 3600,
  });
const yes = async () => true;

afterEach(() => {
  vi.unstubAllGlobals();
});
it('only sends the synthetic fixture to authenticated staging and withdraws it', async () => {
  const { config, client, request, vault } = setup(async () => ({
    auth_code: 'code',
    code_verifier: 'verifier',
  }));
  await expect(client().testStaging()).rejects.toThrow(
    'Staging login required'
  );
  expect(request).not.toHaveBeenCalled();
  config.release = 'staging';
  request
    .mockResolvedValueOnce(auth())
    .mockResolvedValueOnce(ok())
    .mockResolvedValueOnce(ok());
  await client().testStaging();
  expect(request.mock.calls.map(([, options]) => options?.method)).toEqual([
    'POST',
    'PUT',
    'DELETE',
  ]);
  expect(JSON.parse(String(request.mock.calls[1][1]?.body))).toEqual({
    schema: 2,
    timings: { '127:4011:724': { seconds: 21.49, count: 4 } },
  });
  expect((await vault.load())?.summary).toBeUndefined();
});
it('does not delete a previous snapshot after a rejected fixture upload', async () => {
  const { config, client, request } = setup(async () => ({
    auth_code: 'code',
    code_verifier: 'verifier',
  }));
  config.release = 'staging';
  request
    .mockResolvedValueOnce(auth())
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(client().testStaging()).rejects.toThrow('Staging upload failed');
  expect(request.mock.calls.at(-1)?.[1]?.method).toBe('PUT');
});
it('serialises enrollment, signs each operation and persists the same key across refresh and restart', async () => {
  const { client, vault, request, config } = setup();
  request
    .mockResolvedValueOnce(auth())
    .mockResolvedValueOnce(ok())
    .mockResolvedValueOnce(ok());
  const first = client();
  await Promise.all([first.download(), first.sync('{}', yes)]);
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls[0][0]).toBe(config.base + '/auth/v1/signup');
  const state = await vault.load();
  expect(state?.refresh).toBe('refresh1');
  const second = client();
  await second.sync('{}', yes);
  expect(request).toHaveBeenCalledTimes(3);
  request
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(auth(2))
    .mockResolvedValueOnce(ok());
  await second.download();
  expect(request.mock.calls[4][0]).toBe(
    config.base + '/auth/v1/token?grant_type=refresh_token'
  );
  expect((await vault.load())?.refresh).toBe('refresh2');
  request.mockResolvedValueOnce(ok());
  await second.sync(undefined, yes);
  expect((await vault.load())?.summary).toBeUndefined();
  const ids = new Set();
  for (const [url, opts] of request.mock.calls.filter(([u]) =>
    String(u).endsWith('/pit-timing')
  )) {
    const headers = new Headers(opts?.headers);
    const proof = headers.get('dpop') ?? '';
    const { jwk } = decodeProtectedHeader(proof);
    if (!jwk) throw Error('Missing public key');
    expect(jwk).not.toHaveProperty('d');
    expect(jwk.x).toEqual(state?.privateKey.x);
    const { payload } = await jwtVerify(proof, await importJWK(jwk, 'ES256'), {
      algorithms: ['ES256'],
    });
    const hash = (text: string) =>
      createHash('sha256').update(text).digest('base64url');
    expect(payload).toMatchObject({
      htu: url,
      htm: opts?.method,
      release: config.release,
      body_hash: hash(String(opts?.body ?? '')),
      ath: hash(headers.get('authorization')?.slice(7) ?? ''),
    });
    ids.add(payload.jti);
  }
  expect(ids.size).toBe(5);
});
it('retries an interrupted write and withdrawal without silently recreating a denied identity', async () => {
  const { client, vault, request } = setup();
  request.mockResolvedValueOnce(auth()).mockRejectedValueOnce(Error('offline'));
  await expect(client().sync('{}', yes)).rejects.toThrow('offline');
  expect((await vault.load())?.summary).toBe('pending');
  request.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await client().sync('{}', yes);
  expect((await vault.load())?.summary).toBe('pending');
  request.mockResolvedValueOnce(ok());
  await client().sync(undefined, yes);
  expect(request.mock.calls.map(([, opts]) => opts?.method)).toEqual([
    'POST',
    'PUT',
    'PUT',
    'DELETE',
  ]);
});
it('rechecks consent after authentication and skips enrolment just to withdraw', async () => {
  const { client, request } = setup();
  await client().sync(undefined, yes);
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(auth());
  await client().sync(
    '{}',
    vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  );
  expect(request).toHaveBeenCalledTimes(1);
});
it('staging requires the browser grant and never falls back to anonymous signup', async () => {
  const github = vi
    .fn()
    .mockResolvedValue({ auth_code: 'code', code_verifier: 'verifier' });
  const { client, request } = setup(github);
  request.mockResolvedValueOnce(new Response(null, { status: 400 }));
  await expect(client().download()).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0]).toContain('grant_type=pkce');
});
