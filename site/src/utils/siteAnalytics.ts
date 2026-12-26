import type { PostHog } from 'posthog-js';

type SiteEvent =
  | ['download_clicked', { destination: 'installer' | 'releases' }]
  | ['community_link_clicked', { destination: 'github' | 'discord' }]
  | [
      'widget_preview_interacted',
      { widget: string; source: 'race' | 'explorer' },
    ];

async function loadAnalytics(token: string, host: string) {
  const { default: posthog } = await import('posthog-js');
  posthog.init(token, {
    api_host: host,
    defaults: '2026-08-30',
    capture_pageview: true,
    cookieless_mode: 'always',
    person_profiles: 'never',
    disable_session_recording: true,
    // Only send explicit interactions, never preview settings or search text.
    autocapture: false,
  });
  return posthog;
}

let analytics: Promise<PostHog | undefined> | undefined;

export function initSiteAnalytics() {
  const token = import.meta.env.VITE_POSTHOG_SITE_KEY;
  const host = import.meta.env.VITE_POSTHOG_SITE_HOST;
  if (
    !import.meta.env.PROD ||
    !token ||
    !host ||
    window.self !== window.top ||
    !['irdashies.com', 'www.irdashies.com'].includes(location.hostname) ||
    navigator.doNotTrack === '1'
  ) {
    return;
  }

  // A blocked SDK must not interrupt the site.
  analytics ??= loadAnalytics(token, host).catch(() => undefined);
}

export function trackSiteEvent(...[event, properties]: SiteEvent) {
  void analytics
    ?.then((posthog) => posthog?.capture(event, properties))
    .catch(() => undefined);
}
