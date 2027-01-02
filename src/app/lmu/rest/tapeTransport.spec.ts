import { describe, expect, it, vi } from 'vitest';
import {
  createLmuTapeRestTransport,
  TAPE_REST_FAILURE_KEY,
} from './tapeTransport';

describe('createLmuTapeRestTransport', () => {
  it('serves a recorded body as a successful response', async () => {
    const transport = createLmuTapeRestTransport({
      readRest: () => '{"total":30}',
    });

    await expect(transport('/rest/strategy/pitstop-estimate')).resolves.toEqual(
      {
        ok: true,
        body: '{"total":30}',
      }
    );
  });

  it('asks the tape for the path it was given', async () => {
    const readRest = vi.fn(() => '{}');
    await createLmuTapeRestTransport({ readRest })('/rest/sessions');

    expect(readRest).toHaveBeenCalledWith('/rest/sessions');
  });

  it('reports a path with nothing recorded yet as pending, not failed', async () => {
    // REST records are interleaved with snapshots, so early in playback a path
    // legitimately has no body. A failure here would latch the task off
    // seconds into every replay.
    const transport = createLmuTapeRestTransport({ readRest: () => null });

    await expect(transport('/rest/sessions')).resolves.toEqual({
      ok: false,
      reason: 'pending',
    });
  });

  it('serves an empty recorded body rather than calling it absent', async () => {
    // A recorded empty string is a thing the sim actually served; only null
    // means "not in this tape".
    const transport = createLmuTapeRestTransport({ readRest: () => '' });

    await expect(transport('/rest/x')).resolves.toEqual({ ok: true, body: '' });
  });

  it('does not throw when the tape read fails', async () => {
    const transport = createLmuTapeRestTransport({
      readRest: () => {
        throw new Error('tape gone');
      },
    });

    await expect(transport('/rest/x')).resolves.toEqual({
      ok: false,
      reason: 'network',
    });
  });

  describe('session invalidation', () => {
    it('withholds an old-session body that reached the cache before invalidation', async () => {
      let body: string | null = '{"0":"1"}';
      let revision = 1;
      const transport = createLmuTapeRestTransport({
        readRest: () => body,
        readRestRevision: () => revision,
      });
      await expect(transport('/rest/watch/standings')).resolves.toEqual({
        ok: true,
        body: '{"0":"1"}',
      });

      // A late old-session record lands after the last poll, before reset.
      body = '{"0":"9"}';
      revision = 2;
      transport.invalidate?.('/rest/watch/standings');
      await expect(transport('/rest/watch/standings')).resolves.toEqual({
        ok: false,
        reason: 'pending',
      });

      // Only a record appended after the boundary is fresh, even if unchanged.
      body = '{"0":"2"}';
      revision = 3;
      await expect(transport('/rest/watch/standings')).resolves.toEqual({
        ok: true,
        body: '{"0":"2"}',
      });
    });

    it('withholds an unscoped fallback until a current-session record replaces it', async () => {
      let body: string | null = '{"0":"1"}';
      let revision = 1;
      let session = 0;
      const transport = createLmuTapeRestTransport({
        readRest: () => body,
        readRestRevision: () => revision,
        readRestSession: () => session,
      });
      await expect(transport('/rest/watch/standings')).resolves.toEqual({
        ok: true,
        body: '{"0":"1"}',
      });

      transport.invalidate?.('/rest/watch/standings');
      body = '{"0":"9"}';
      revision = 2;
      await expect(transport('/rest/watch/standings')).resolves.toEqual({
        ok: false,
        reason: 'pending',
      });

      session = 2;
      await expect(transport('/rest/watch/standings')).resolves.toEqual({
        ok: true,
        body: '{"0":"9"}',
      });
    });

    it('keeps a new-session record that was already applied at the boundary', async () => {
      let body: string | null = '{"0":"2"}';
      let revision = 2;
      const transport = createLmuTapeRestTransport({
        readRest: () => body,
        readRestRevision: () => revision,
        readRestSession: () => 2,
      });
      transport.invalidate?.('/rest/watch/standings');
      await expect(transport('/rest/watch/standings')).resolves.toEqual({
        ok: true,
        body: '{"0":"2"}',
      });

      // The source hides old-session records itself until a current record lands.
      body = null;
      await expect(transport('/rest/watch/standings')).resolves.toEqual({
        ok: false,
        reason: 'pending',
      });
      body = '{"0":"3"}';
      revision = 3;
      await expect(transport('/rest/watch/standings')).resolves.toEqual({
        ok: true,
        body: '{"0":"3"}',
      });
    });

    it('accepts a fresh record after invalidation even when its body is unchanged', async () => {
      let revision = 1;
      const transport = createLmuTapeRestTransport({
        readRest: () => '{"0":"1"}',
        readRestRevision: () => revision,
      });
      await transport('/rest/watch/standings');
      transport.invalidate?.('/rest/watch/standings');
      await expect(transport('/rest/watch/standings')).resolves.toEqual({
        ok: false,
        reason: 'pending',
      });

      revision = 2;
      await expect(transport('/rest/watch/standings')).resolves.toEqual({
        ok: true,
        body: '{"0":"1"}',
      });
    });

    it('withholds a cached changed body until a new record revision arrives', async () => {
      let body: string | null = '{"0":"1"}';
      let revision = 1;
      const transport = createLmuTapeRestTransport({
        readRest: () => body,
        readRestRevision: () => revision,
      });
      await transport('/rest/watch/standings');
      transport.invalidate?.('/rest/watch/standings');

      body = '{"0":"2"}';
      await expect(transport('/rest/watch/standings')).resolves.toEqual({
        ok: false,
        reason: 'pending',
      });

      revision = 2;
      await expect(transport('/rest/watch/standings')).resolves.toEqual({
        ok: true,
        body: '{"0":"2"}',
      });
    });

    it('forgets stale state on reset, so a looped replay starts clean', async () => {
      let revision = 1;
      const transport = createLmuTapeRestTransport({
        readRest: () => '{"0":"1"}',
        readRestRevision: () => revision,
      });
      await transport('/rest/watch/standings');
      transport.invalidate?.('/rest/watch/standings');
      await expect(transport('/rest/watch/standings')).resolves.toEqual({
        ok: false,
        reason: 'pending',
      });

      transport.reset?.();
      await expect(transport('/rest/watch/standings')).resolves.toEqual({
        ok: true,
        body: '{"0":"1"}',
      });
      revision = 2;
    });
  });

  describe('a recorded failure', () => {
    const served = (body: string) =>
      createLmuTapeRestTransport({ readRest: () => body })(
        '/rest/sessions/GetGameState'
      );

    it('serves an error answer as the failure it was, body and all', async () => {
      // As the recorder writes it, for GetGameState's 404 and the
      // `unavailable` answer an error status carries.
      const unavailable = '{"status": "unavailable"}';
      await expect(
        served(
          JSON.stringify({
            [TAPE_REST_FAILURE_KEY]: {
              reason: 'status',
              status: 503,
              body: unavailable,
            },
          })
        )
      ).resolves.toEqual({
        ok: false,
        reason: 'status',
        status: 503,
        body: unavailable,
      });
    });

    it('serves the sim going away as a refusal', async () => {
      await expect(
        served(`{"${TAPE_REST_FAILURE_KEY}":{"reason":"refused","body":""}}`)
      ).resolves.toEqual({ ok: false, reason: 'refused' });
    });

    it('serves anything else that starts like one as the body it is', async () => {
      for (const body of [
        `{"${TAPE_REST_FAILURE_KEY}":{"reason":"later"}}`,
        `{"${TAPE_REST_FAILURE_KEY}":`,
      ]) {
        await expect(served(body)).resolves.toEqual({ ok: true, body });
      }
    });
  });
});
