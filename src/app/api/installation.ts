import { createHash, randomUUID } from 'node:crypto';
import { exportJWK, generateKeyPair, importJWK, SignJWT, type JWK } from 'jose';

export const API_ORIGIN = 'https://api.irdashies.com';
export const MAX_SUMMARY_BYTES = 64 * 1024;
export const AUTH_TIMEOUT_MS = 10_000;

export interface ApiConfig {
  base: string;
  publishableKey: string;
  release: string | (() => Promise<string>);
  developer?: { id: string; canWrite?: boolean; loadKey(): Promise<JWK> };
}

export interface Credentials {
  privateKey: JWK;
  access: string;
  refresh: string;
  expires: number;
  // A digest is acknowledged. Pending uploads and withdrawals have unknown
  // server state and must reconcile in either direction after a restart.
  summary?: string;
}

export class ApiAccessDenied extends Error {
  constructor(readonly status: number) {
    super();
    this.name = 'ApiAccessDenied';
  }
}

export interface Vault {
  load(): Promise<Credentials | undefined>;
  save(value: Credentials): Promise<void>;
}

const hash = (s: string) => createHash('sha256').update(s).digest('base64url');

export async function createProof(
  credentials: Credentials,
  url: string,
  method: string,
  body: string,
  release: string
) {
  const { kty, crv, x, y } = credentials.privateKey;
  const key = await importJWK(credentials.privateKey, 'ES256');
  return new SignJWT({
    htu: url,
    htm: method,
    ath: hash(credentials.access),
    body_hash: hash(body),
    release,
  })
    .setProtectedHeader({
      alg: 'ES256',
      typ: 'dpop+jwt',
      jwk: { kty, crv, x, y },
    })
    .setJti(randomUUID())
    .setIssuedAt()
    .sign(key);
}

export class Installation {
  private queue = Promise.resolve();
  private readonly downloads = new AbortController();
  constructor(
    private config: ApiConfig,
    private vault: Vault
  ) {}

  // Refresh tokens rotate. Serialise the daily check and upload/withdrawal,
  // including persistence, so concurrent startup work cannot fork an identity.
  private run<T>(fn: () => Promise<T>) {
    const result = this.queue.then(fn);
    this.queue = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  }

  private async session(
    saved?: Credentials,
    force = false
  ): Promise<Credentials> {
    if (this.config.release === 'developer') {
      const developer = this.config.developer;
      if (!developer) throw Error('Registered developer key required');
      // Only the public developer ID travels in the bearer header. The
      // request proof must match the key registered for that ID.
      return {
        privateKey: await developer.loadKey(),
        access: developer.id,
        refresh: '',
        expires: 0,
        summary: saved?.summary,
      };
    }
    if (saved && !force && saved.expires > Date.now() + 60000) return saved;
    // No new grants after shutdown begins, including a queued PUT/DELETE or
    // a late 401. Once issued, a refresh must finish saving its rotated token.
    this.downloads.signal.throwIfAborted();
    const grant = saved ? 'token?grant_type=refresh_token' : 'signup';
    const payload = saved ? { refresh_token: saved.refresh } : { data: {} };
    const auth = await fetch(this.config.base + '/auth/v1/' + grant, {
      method: 'POST',
      headers: {
        apikey: this.config.publishableKey,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
    });
    // Never re-enrol on denial, an expired refresh grant or a network error.
    if (saved && [400, 401, 403, 422].includes(auth.status))
      throw new ApiAccessDenied(auth.status);
    if (!auth.ok) throw Error('irDashies API authentication unavailable');
    const data = await auth.json();
    if (
      typeof data.access_token !== 'string' ||
      !data.access_token ||
      typeof data.refresh_token !== 'string' ||
      !data.refresh_token ||
      !Number.isFinite(data.expires_in) ||
      data.expires_in <= 0
    )
      throw Error('Invalid irDashies API session');
    const privateKey =
      saved?.privateKey ??
      (await exportJWK(
        (await generateKeyPair('ES256', { extractable: true })).privateKey
      ));
    const next = {
      ...saved,
      privateKey,
      access: data.access_token,
      refresh: data.refresh_token,
      expires: Date.now() + data.expires_in * 1000,
    };
    await this.vault.save(next);
    return next;
  }

  private async send(
    saved: Credentials,
    method: string,
    body = '',
    allowed?: () => Promise<boolean>
  ) {
    const signal = method === 'GET' ? this.downloads.signal : undefined;
    signal?.throwIfAborted();
    const url = this.config.base + '/functions/v1/pit-timing';
    const release =
      typeof this.config.release === 'string'
        ? this.config.release
        : await this.config.release();
    let credentials = saved;
    for (let attempt = 0; ; attempt++) {
      const proof = await createProof(credentials, url, method, body, release);
      if (allowed && !(await allowed()))
        return new Response(null, { status: 403 });
      const response = await fetch(url, {
        method,
        headers: {
          ...(this.config.publishableKey
            ? { apikey: this.config.publishableKey }
            : {}),
          authorization: 'Bearer ' + credentials.access,
          dpop: proof,
          ...(this.config.base === API_ORIGIN
            ? { 'x-irdashies-api': 'v1' }
            : {}),
          ...(method === 'GET' ? { 'x-pit-catalogue-version': '3' } : {}),
          'content-type': 'application/json',
        },
        body: body || undefined,
        redirect: 'error',
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(10000)])
          : AbortSignal.timeout(10000),
      });
      if (response.status !== 401 || attempt > 0 || release === 'developer') {
        if (
          method !== 'GET' &&
          (response.status === 401 || response.status === 403)
        ) {
          await response.body?.cancel();
          throw new ApiAccessDenied(response.status);
        }
        return response;
      }
      await response.body?.cancel();
      signal?.throwIfAborted();
      credentials = await this.session(credentials, true);
    }
  }

  download = () =>
    this.run(async () => {
      this.downloads.signal.throwIfAborted();
      const saved = this.config.developer ? undefined : await this.vault.load();
      this.downloads.signal.throwIfAborted();
      return this.send(await this.session(saved), 'GET');
    });

  stopDownloads() {
    // Cancel reads, but never interrupt an Auth response or the vault write
    // that persists a rotated refresh token.
    this.downloads.abort();
    return this.queue;
  }

  sync(body: string | undefined, allowed: () => Promise<boolean>) {
    if (this.config.release === 'developer' && !this.config.developer?.canWrite)
      throw Error('Developer access is read-only');
    return this.run(async () => {
      const saved = await this.vault.load();
      if (!body || !(await allowed())) {
        if (!saved?.summary) return;
        // DELETE may succeed even when the response never arrives. Invalidate
        // the digest first so renewed consent can re-upload identical data.
        if (saved.summary !== 'withdrawing') {
          saved.summary = 'withdrawing';
          await this.vault.save(saved);
        }
        // Use the remaining lifetime even inside the normal refresh window.
        // A 401 still gets one refresh attempt in send().
        const credentials =
          !this.config.developer && saved.expires > Date.now()
            ? saved
            : await this.session(saved);
        const response = await this.send(credentials, 'DELETE');
        if (response.status !== 204)
          throw Error('Pit timing withdrawal failed');
        await this.ack(undefined);
        return;
      }
      const digest = hash(body);
      if (
        saved?.summary === digest ||
        Buffer.byteLength(body) > MAX_SUMMARY_BYTES
      )
        return;
      const credentials = await this.session(saved);
      credentials.summary = 'pending';
      // The developer key stays in the checkout. Its vault only needs
      // acknowledgement state, including an interrupted PUT or DELETE.
      await this.vault.save(
        this.config.developer ? { ...credentials, privateKey: {} } : credentials
      );
      const response = await this.send(credentials, 'PUT', body, allowed);
      if (
        response.status === 408 ||
        response.status === 429 ||
        response.status >= 500
      )
        throw Error('Pit timing upload temporarily unavailable');
      if (response.status === 204) await this.ack(digest);
    });
  }

  private async ack(summary: string | undefined) {
    const latest = await this.vault.load();
    if (latest) await this.vault.save({ ...latest, summary });
  }
}
