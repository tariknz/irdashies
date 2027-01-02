import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createLmuOwnNationality,
  LMU_PROFILE_PATH,
  PROFILE_RETRY_MS,
} from './ownNationality';
import type { LmuRestResponse } from './rest/poller';

const OFFLINE = { gameMode: 0 };
const profile = (nationality: unknown): LmuRestResponse => ({
  ok: true,
  body: JSON.stringify({ name: 'Ada Lovelace', nationality }),
});
const refused: LmuRestResponse = { ok: false, reason: 'refused' };
/** Lets the answer be handled. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('the player nationality in the LMU profile', () => {
  const transport = vi.fn<(path: string) => Promise<LmuRestResponse>>();
  const onChange = vi.fn();
  const create = () => createLmuOwnNationality({ transport, onChange });

  beforeEach(() => vi.resetAllMocks());

  it('is asked for once in an offline session', async () => {
    transport.mockResolvedValue(profile('US'));
    const own = create();
    expect(own.get()).toBeUndefined();
    own.observe(OFFLINE, 0);
    await settle();
    own.observe(OFFLINE, PROFILE_RETRY_MS * 2);
    expect(transport).toHaveBeenCalledExactlyOnceWith(LMU_PROFILE_PATH);
    expect(own.get()).toBe('US');
    expect(onChange).toHaveBeenCalledOnce();
  });

  it('is not asked for online', () => {
    create().observe({ gameMode: 2 }, 0);
    expect(transport).not.toHaveBeenCalled();
  });

  it('follows what LMU gives at the next session', async () => {
    transport.mockResolvedValueOnce(profile('US'));
    const own = create();
    own.observe(OFFLINE, 0);
    await settle();

    transport.mockResolvedValueOnce(profile('FR'));
    own.restart();
    expect(own.get()).toBe('US');
    own.observe(OFFLINE, 1);
    await settle();
    expect(own.get()).toBe('FR');
    expect(onChange).toHaveBeenCalledTimes(2);

    // The same again is no reason to publish the session again.
    transport.mockResolvedValueOnce(profile('FR'));
    own.restart();
    own.observe(OFFLINE, 2);
    await settle();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['empty', profile('')],
    ['the unknown flag', profile('UN')],
    ['missing', profile(undefined)],
    ['no object', { ok: true, body: 'null' } as const],
    ['no JSON', { ok: true, body: '<html>' } as const],
  ])('is none when it is %s', async (_, response) => {
    transport.mockResolvedValue(response);
    const own = create();
    own.observe(OFFLINE, 0);
    await settle();
    expect(own.get()).toBeUndefined();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('is asked for again while LMU answers without one', async () => {
    transport.mockResolvedValueOnce(profile(''));
    transport.mockResolvedValue(profile('US'));
    const own = create();
    own.observe(OFFLINE, 0);
    await settle();
    expect(own.get()).toBeUndefined();
    own.observe(OFFLINE, PROFILE_RETRY_MS);
    await settle();
    own.observe(OFFLINE, PROFILE_RETRY_MS * 2);
    expect(own.get()).toBe('US');
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('drops an answer from before the session changed', async () => {
    let answer: (response: LmuRestResponse) => void = () => undefined;
    transport.mockReturnValueOnce(new Promise((done) => (answer = done)));
    const own = create();
    own.observe(OFFLINE, 0);
    own.restart();
    answer(profile('US'));
    await settle();
    expect(own.get()).toBeUndefined();
  });

  it('is asked for again while LMU does not answer, then given up', async () => {
    transport.mockResolvedValue(refused);
    const own = create();
    own.observe(OFFLINE, 0);
    await settle();
    own.observe(OFFLINE, PROFILE_RETRY_MS - 1);
    expect(transport).toHaveBeenCalledTimes(1);
    for (let i = 1; i < 20; i++) {
      own.observe(OFFLINE, i * PROFILE_RETRY_MS);
      await settle();
    }
    expect(transport).toHaveBeenCalledTimes(6);
    own.restart();
    own.observe(OFFLINE, 0);
    expect(transport).toHaveBeenCalledTimes(7);
  });
});
