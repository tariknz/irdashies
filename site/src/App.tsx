import { lazy } from 'react';
import { preload } from 'react-dom';
import { GithubLogo } from '@phosphor-icons/react';
import { trackSiteEvent } from './utils/siteAnalytics';
import { SiteHeading } from './i18n/SiteTrans';
import { useSiteT } from './i18n/siteLanguage';
import { DeferredPreview } from './components/DeferredPreview';
import { LanguagePicker } from './components/LanguagePicker';
import { RacePoster } from './components/RacePoster';
import { Hero } from './sections/Hero';
import { Features } from './sections/Features';
import { RacingTools } from './sections/RacingTools';
import { Community } from './sections/Community';
import { Footer } from './sections/Footer';

/** With the app's texts in the page's language, which a preview draws. */
async function loadPreview<T>(load: () => Promise<T>): Promise<T> {
  const [preview] = await Promise.all([
    load(),
    import('./i18n/previewLanguage').then((m) => m.previewLanguageReady),
  ]);
  return preview;
}

const LivePreview = lazy(() => {
  // Start the opening telemetry alongside the widget bundle, only once
  // DeferredPreview has brought the race into view.
  preload('/road-atlanta/clip-0.json.gz', {
    as: 'fetch',
    crossOrigin: 'anonymous',
  });
  preload('/road-atlanta/lap-1.json.gz', {
    as: 'fetch',
    crossOrigin: 'anonymous',
  });
  return loadPreview(() =>
    import('./sections/LivePreview').then((m) => ({
      default: m.LivePreview,
    }))
  );
});
const WidgetExplorer = lazy(() =>
  loadPreview(() => import('./sections/WidgetExplorer'))
);

export function App() {
  const t = useSiteT();
  return (
    <div className="min-h-screen bg-slate-950 text-white font-sans antialiased">
      <a
        href="https://github.com/tariknz/irdashies"
        onClick={() =>
          trackSiteEvent('community_link_clicked', { destination: 'github' })
        }
        target="_blank"
        rel="noopener noreferrer"
        className="fixed top-4 right-4 z-50 hidden sm:flex items-center gap-2 px-3 py-2 bg-slate-800/80 hover:bg-slate-700/80 backdrop-blur-sm border border-slate-700/50 rounded-sm text-slate-300 hover:text-white text-sm font-medium transition-colors"
      >
        <GithubLogo size={20} weight="fill" />
        GitHub
      </a>
      <LanguagePicker />
      <Hero />
      <section
        id="preview"
        aria-labelledby="race-heading"
        className="px-4 py-8 sm:px-6"
      >
        <div className="mx-auto w-full max-w-7xl mb-4">
          <h2
            id="race-heading"
            className="text-2xl md:text-3xl font-black uppercase tracking-tight"
          >
            <SiteHeading i18nKey="race.title" />
          </h2>
          <p className="text-sm text-slate-400 mt-1">{t('race.subtitle')}</p>
        </div>
        <DeferredPreview
          threshold={0.5}
          fallback={
            <a
              href="#preview"
              aria-label={t('race.view.ariaLabel')}
              className="relative mx-auto block max-w-7xl overflow-hidden rounded-sm border border-slate-700/50 bg-slate-900 pt-[39px]"
            >
              <div className="aspect-[640/648] motion-reduce:aspect-video md:aspect-video" />
              <RacePoster />
            </a>
          }
        >
          <LivePreview />
        </DeferredPreview>
      </section>
      <DeferredPreview
        id="widgets"
        threshold={0.1}
        fallback={
          <div
            className="grid h-298 place-items-center text-sm text-slate-400 lg:h-226"
            role="status"
          >
            {t('widgets.loading')}
          </div>
        }
      >
        <WidgetExplorer />
      </DeferredPreview>
      <div className="mt-6 px-4 text-base leading-relaxed text-slate-300 sm:px-6">
        <div className="mx-auto max-w-7xl">
          <RacingTools />
          <Features />
        </div>
      </div>
      <Community />
      <Footer />
    </div>
  );
}
