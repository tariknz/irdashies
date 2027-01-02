// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const posthog = vi.hoisted(() => ({ init: vi.fn(), capture: vi.fn() }));
vi.mock('posthog-js', () => ({ default: posthog }));

beforeEach(() => {
  vi.stubEnv('PROD', true);
  vi.stubEnv('VITE_POSTHOG_SITE_KEY', 'website-token');
  vi.stubEnv('VITE_POSTHOG_SITE_HOST', 'https://eu.i.posthog.com');
  vi.stubGlobal('window', { self: globalThis, top: globalThis });
  vi.stubGlobal('location', { hostname: 'www.irdashies.com' });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.clearAllMocks();
});

it.each(['irdashies.com', 'www.irdashies.com'])(
  'tracks a single page load on %s and queues early clicks',
  async (hostname) => {
    vi.stubGlobal('location', { hostname });
    const { initSiteAnalytics, trackSiteEvent } =
      await import('./siteAnalytics');
    initSiteAnalytics();
    initSiteAnalytics();
    trackSiteEvent('download_clicked', { destination: 'installer' });
    await vi.dynamicImportSettled();

    expect(posthog.init).toHaveBeenCalledExactlyOnceWith(
      'website-token',
      expect.objectContaining({
        api_host: 'https://eu.i.posthog.com',
        capture_pageview: true,
        cookieless_mode: 'always',
        person_profiles: 'never',
        disable_session_recording: true,
        autocapture: false,
      })
    );
    expect(posthog.capture).toHaveBeenCalledExactlyOnceWith(
      'download_clicked',
      { destination: 'installer' }
    );
  }
);

it.each([
  ['development', () => vi.stubEnv('PROD', false)],
  ['missing token', () => vi.stubEnv('VITE_POSTHOG_SITE_KEY', '')],
  ['missing host', () => vi.stubEnv('VITE_POSTHOG_SITE_HOST', '')],
  ['local preview', () => vi.stubGlobal('location', { hostname: 'localhost' })],
  ['embedded page', () => vi.stubGlobal('window', { self: {}, top: {} })],
  ['Do Not Track', () => vi.stubGlobal('navigator', { doNotTrack: '1' })],
] as const)('skips analytics for %s', async (_, setup) => {
  setup();
  const { initSiteAnalytics, trackSiteEvent } = await import('./siteAnalytics');
  initSiteAnalytics();
  trackSiteEvent('community_link_clicked', { destination: 'discord' });
  await vi.dynamicImportSettled();
  expect(posthog.init).not.toHaveBeenCalled();
  expect(posthog.capture).not.toHaveBeenCalled();
});

it('ignores clicks if the SDK fails to initialise', async () => {
  posthog.init.mockImplementationOnce(() => {
    throw new Error('blocked');
  });
  const { initSiteAnalytics, trackSiteEvent } = await import('./siteAnalytics');
  initSiteAnalytics();
  trackSiteEvent('download_clicked', { destination: 'releases' });
  await vi.dynamicImportSettled();
  expect(posthog.init).toHaveBeenCalledOnce();
  expect(posthog.capture).not.toHaveBeenCalled();
});
