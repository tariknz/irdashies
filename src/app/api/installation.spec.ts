import { it, vi, expect, afterEach } from 'vitest';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { decodeProtectedHeader, importJWK, jwtVerify } from 'jose';
import { createBeforeQuitHandler } from '../shutdownCoordinator';
import {
  AUTH_TIMEOUT_MS,
  ApiAccessDenied,
  Installation,
  type Credentials,
} from './installation';

const developer = {
  id: 'cbfc599b-64e2-47d4-9fc4-b349692872ab',
  canWrite: false,
  loadKey: async () =>
    generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({
      format: 'jwk',
    }),
};
function setup(dev?: typeof developer) {
  let state: Credentials | undefined;
  const vault = {
    load: async () => structuredClone(state),
    save: async (value: Credentials) => {
      state = structuredClone(value);
    },
  };
  const config = {
    base: 'https://api.irdashies.com',
    release: 'e'.repeat(64),
    publishableKey: 'sb_publishable_test',
    developer: dev,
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
  vi.useRealTimers();
});
it('waits past the normal quit deadline for an admitted refresh and vault write', async () => {
  vi.useFakeTimers();
  const { client, request, vault } = setup();
  await vault.save({
    privateKey: await developer.loadKey(),
    access: 'expired',
    refresh: 'refresh1',
    expires: 0,
  });
  const grant = Promise.withResolvers<Response>();
  request.mockReturnValueOnce(grant.promise);
  const saved = Promise.withResolvers<undefined>();
  const save = vault.save;
  vi.spyOn(vault, 'save').mockImplementationOnce(async (value) => {
    await saved.promise;
    await save(value);
  });
  const instance = client();
  const download = expect(instance.download()).rejects.toMatchObject({
    name: 'AbortError',
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(request.mock.calls[0][0]).toContain('grant_type=refresh_token');
  const quit = vi.fn();
  const failure = vi.fn();
  const handler = createBeforeQuitHandler({
    prepareToQuit: vi.fn(),
    shutdown: () => new Promise<void>(() => undefined),
    timeoutMs: 5_000,
    credentialDrain: {
      stop: () => instance.stopDownloads(),
      timeoutMs: AUTH_TIMEOUT_MS + 5_000,
    },
    quit,
    reportFailure: failure,
  });
  handler({ preventDefault: vi.fn() });
  await vi.advanceTimersByTimeAsync(6_000);
  expect(failure).toHaveBeenCalledWith(
    expect.objectContaining({ message: 'Shutdown timed out' })
  );
  expect(quit).not.toHaveBeenCalled();
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(false);
  grant.resolve(auth(2));
  await vi.advanceTimersByTimeAsync(5_000);
  expect(vault.save).toHaveBeenCalledOnce();
  expect(quit).not.toHaveBeenCalled();
  saved.resolve(undefined);
  await download;
  await vi.advanceTimersByTimeAsync(0);
  expect(quit).toHaveBeenCalledOnce();
  expect((await vault.load())?.refresh).toBe('refresh2');
  expect(request).toHaveBeenCalledOnce();
});

it('does not start a new refresh for a late upload rejection during shutdown', async () => {
  const { client, request, vault } = setup();
  const upload = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<undefined>();
  request.mockResolvedValueOnce(auth()).mockImplementationOnce(() => {
    started.resolve(undefined);
    return upload.promise;
  });
  const instance = client();
  const result = expect(instance.sync('{}', yes)).rejects.toMatchObject({
    name: 'AbortError',
  });
  await started.promise;
  const stopped = instance.stopDownloads();
  upload.resolve(new Response(null, { status: 401 }));
  await Promise.all([result, stopped]);
  expect(request).toHaveBeenCalledTimes(2);
  expect((await vault.load())?.summary).toBe('pending');
});

it('aborts a slow catalogue GET on shutdown without discarding the saved session', async () => {
  const { client, request, vault } = setup();
  const started = Promise.withResolvers<undefined>();
  request
    .mockResolvedValueOnce(auth())
    .mockImplementationOnce(async (_, options) => {
      const signal = options?.signal;
      if (!signal) throw Error('Expected a cancellable request');
      started.resolve(undefined);
      return new Promise<Response>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), {
          once: true,
        });
      });
    });
  const instance = client();
  const result = expect(instance.download()).rejects.toMatchObject({
    name: 'AbortError',
  });
  await started.promise;
  await instance.stopDownloads();
  await result;
  expect((await vault.load())?.refresh).toBe('refresh1');
});
it('downloads the production catalogue with a developer signature without signing up or persisting the key', async () => {
  const { config, client, request, vault } = setup(developer);
  config.release = 'developer';
  config.publishableKey = '';
  request.mockResolvedValueOnce(Response.json({ version: 2, timings: {} }));
  expect((await client().download()).status).toBe(200);
  expect(request).toHaveBeenCalledOnce();
  const [url, options] = request.mock.calls[0];
  expect(url).toBe('https://api.irdashies.com/functions/v1/pit-timing');
  expect(options?.method).toBe('GET');
  const headers = new Headers(options?.headers);
  expect(headers.get('authorization')).toBe('Bearer ' + developer.id);
  expect(headers.has('apikey')).toBe(false);
  expect(headers.get('x-irdashies-api')).toBe('v1');
  const proof = headers.get('dpop') ?? '';
  const { jwk } = decodeProtectedHeader(proof);
  if (!jwk) throw Error('Missing developer public key');
  expect(jwk).not.toHaveProperty('d');
  const { payload } = await jwtVerify(proof, await importJWK(jwk, 'ES256'));
  expect(payload).toMatchObject({ release: 'developer', htu: url, htm: 'GET' });
  expect(await vault.load()).toBeUndefined();
});
it('keeps local authentication and signed requests on the local server', async () => {
  const { config, client, request } = setup();
  config.base = 'http://127.0.0.1:54321';
  config.release = 'local';
  request.mockResolvedValueOnce(auth()).mockResolvedValueOnce(ok());
  await client().download();
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    config.base + '/auth/v1/signup',
    config.base + '/functions/v1/pit-timing',
  ]);
  expect(
    new Headers(request.mock.calls[1][1]?.headers).has('x-irdashies-api')
  ).toBe(false);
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
  expect(request.mock.calls[0][0]).toBe(
    'https://api.irdashies.com/auth/v1/signup'
  );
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
    'https://api.irdashies.com/auth/v1/token?grant_type=refresh_token'
  );
  for (const index of [0, 4]) {
    const [, options] = request.mock.calls[index];
    expect(options).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(new Headers(options?.headers).get('apikey')).toBe(
      config.publishableKey
    );
  }
  expect((await vault.load())?.refresh).toBe('refresh2');
  request.mockResolvedValueOnce(ok());
  await second.sync(undefined, yes);
  expect((await vault.load())?.summary).toBeUndefined();
  const ids = new Set();
  for (const [url, opts] of request.mock.calls.filter(([u]) =>
    String(u).endsWith('/pit-timing')
  )) {
    expect(url).toBe('https://api.irdashies.com/functions/v1/pit-timing');
    const headers = new Headers(opts?.headers);
    expect(headers.get('x-irdashies-api')).toBe('v1');
    expect(headers.get('x-pit-catalogue-version')).toBe(
      opts?.method === 'GET' ? '2' : null
    );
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
  await expect(client().sync('{}', yes)).rejects.toBeInstanceOf(
    ApiAccessDenied
  );
  expect((await vault.load())?.summary).toBe('pending');
  request.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(client().sync(undefined, yes)).rejects.toThrow(
    'withdrawal failed'
  );
  expect((await vault.load())?.summary).toBe('withdrawing');
  request.mockResolvedValueOnce(ok());
  await client().sync(undefined, yes);
  expect((await vault.load())?.summary).toBeUndefined();
  expect(request.mock.calls.map(([, opts]) => opts?.method)).toEqual([
    'POST',
    'PUT',
    'PUT',
    'DELETE',
    'DELETE',
  ]);
});
it.each([408, 429, 503])(
  'keeps uploads retryable after HTTP %i',
  async (status) => {
    const { client, vault, request } = setup();
    request
      .mockResolvedValueOnce(auth())
      .mockResolvedValueOnce(new Response(null, { status }))
      .mockResolvedValueOnce(ok());
    await expect(client().sync('{}', yes)).rejects.toThrow(
      'upload temporarily unavailable'
    );
    expect((await vault.load())?.summary).toBe('pending');
    await client().sync('{}', yes);
    await client().sync('{}', yes);
    expect(request.mock.calls.map(([, opts]) => opts?.method)).toEqual([
      'POST',
      'PUT',
      'PUT',
    ]);
  }
);
it('restores an identical summary after DELETE succeeds but its acknowledgement is lost', async () => {
  const { client, vault, request } = setup();
  request.mockResolvedValueOnce(auth()).mockResolvedValueOnce(ok());
  await client().sync('{}', yes);
  const digest = (await vault.load())?.summary;
  let marker;
  request.mockImplementationOnce(async () => {
    marker = (await vault.load())?.summary;
    throw Error('response lost');
  });
  await expect(client().sync(undefined, yes)).rejects.toThrow('response lost');
  expect(marker).toBe('withdrawing');
  request.mockResolvedValueOnce(ok());
  await client().sync('{}', yes);
  expect(request.mock.calls.map(([, opts]) => opts?.method)).toEqual([
    'POST',
    'PUT',
    'DELETE',
    'PUT',
  ]);
  expect((await vault.load())?.summary).toBe(digest);
});
it('uses the final seconds of a valid session for withdrawal without refreshing', async () => {
  const { client, vault, request } = setup();
  request
    .mockResolvedValueOnce(auth())
    .mockResolvedValueOnce(ok())
    .mockResolvedValueOnce(ok());
  await client().sync('{}', yes);
  const saved = await vault.load();
  if (!saved) throw Error('Missing session');
  await vault.save({ ...saved, expires: Date.now() + 30000 });
  await client().sync(undefined, yes);
  expect(request.mock.calls.map(([, opts]) => opts?.method)).toEqual([
    'POST',
    'PUT',
    'DELETE',
  ]);
  expect((await vault.load())?.summary).toBeUndefined();
});
it.each([401, 403])(
  'retains a denied DELETE (%i) until access returns',
  async (status) => {
    const { client, vault, request } = setup();
    request.mockResolvedValueOnce(auth()).mockResolvedValueOnce(ok());
    await client().sync('{}', yes);
    const saved = await vault.load();
    if (status === 401)
      request
        .mockResolvedValueOnce(new Response(null, { status }))
        .mockResolvedValueOnce(auth(2));
    request.mockResolvedValueOnce(new Response(null, { status }));
    await expect(client().sync(undefined, yes)).rejects.toMatchObject({
      status,
    });
    expect(await vault.load()).toMatchObject({
      summary: 'withdrawing',
      privateKey: saved?.privateKey,
    });
    request.mockResolvedValueOnce(ok());
    await client().sync(undefined, yes);
    expect(request.mock.calls.at(-1)?.[1]?.method).toBe('DELETE');
    expect(await vault.load()).toMatchObject({
      summary: undefined,
      privateKey: saved?.privateKey,
    });
  }
);
it('keeps a withdrawal outstanding on rejected refresh without replacing the identity', async () => {
  const { client, vault, request } = setup();
  request.mockResolvedValueOnce(auth()).mockResolvedValueOnce(ok());
  await client().sync('{}', yes);
  const saved = await vault.load();
  if (!saved) throw Error('Missing session');
  await vault.save({ ...saved, expires: 0 });
  request.mockResolvedValueOnce(new Response(null, { status: 400 }));
  await expect(client().sync(undefined, yes)).rejects.toBeInstanceOf(
    ApiAccessDenied
  );
  expect(await vault.load()).toMatchObject({
    summary: 'withdrawing',
    refresh: saved.refresh,
    privateKey: saved.privateKey,
  });
  expect(request).toHaveBeenCalledTimes(3);
  expect(request.mock.calls[2][0]).toContain('grant_type=refresh_token');
  request.mockResolvedValueOnce(auth(2)).mockResolvedValueOnce(ok());
  await client().sync(undefined, yes);
  expect(request.mock.calls[3][0]).toContain('grant_type=refresh_token');
  expect(request.mock.calls[4][1]?.method).toBe('DELETE');
  expect(await vault.load()).toMatchObject({
    privateKey: saved.privateKey,
    summary: undefined,
  });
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
it('rejects developer writes by default and never falls back to anonymous signup', async () => {
  const { client, config, request } = setup();
  config.release = 'developer';
  await expect(client().download()).rejects.toThrow(
    'Registered developer key required'
  );
  config.developer = developer;
  expect(() => client().sync('{}', yes)).toThrow('read-only');
  expect(() => client().sync(undefined, yes)).toThrow('read-only');
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(new Response(null, { status: 401 }));
  expect((await client().download()).status).toBe(401);
  expect(request).toHaveBeenCalledOnce();
});

it('signs developer uploads and withdrawals without persisting the private key', async () => {
  const key = await developer.loadKey();
  const writer = { ...developer, canWrite: true, loadKey: async () => key };
  const { client, config, request, vault } = setup(writer);
  config.release = 'developer';
  config.publishableKey = '';
  request.mockResolvedValueOnce(ok()).mockResolvedValueOnce(ok());
  await client().sync('{}', yes);
  expect((await vault.load())?.privateKey).toEqual({});
  await client().sync('{}', yes);
  await client().sync('{}', async () => false);
  expect((await vault.load())?.summary).toBeUndefined();
  expect(request.mock.calls.map(([, init]) => init?.method)).toEqual([
    'PUT',
    'DELETE',
  ]);
  for (const [url, init] of request.mock.calls) {
    const headers = new Headers(init?.headers);
    expect(headers.get('authorization')).toBe('Bearer ' + developer.id);
    expect(headers.has('apikey')).toBe(false);
    const proof = headers.get('dpop');
    if (!proof) throw Error('Missing developer proof');
    expect(decodeProtectedHeader(proof).jwk).not.toHaveProperty('d');
    const { payload } = await jwtVerify(
      proof,
      await importJWK(
        { kty: key.kty, crv: key.crv, x: key.x, y: key.y },
        'ES256'
      )
    );
    expect(payload).toMatchObject({
      release: 'developer',
      htu: url,
      htm: init?.method,
    });
  }
});
