import { lazy } from 'react';
import { preload } from 'react-dom';
import { GithubLogo } from '@phosphor-icons/react';
import { trackSiteEvent } from './utils/siteAnalytics';
import { DeferredPreview } from './components/DeferredPreview';
import { RacePoster } from './components/RacePoster';
import { Hero } from './sections/Hero';
import { Features } from './sections/Features';
import { RacingTools } from './sections/RacingTools';
import { Community } from './sections/Community';
import { Footer } from './sections/Footer';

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
  return import('./sections/LivePreview').then((m) => ({
    default: m.LivePreview,
  }));
});
const WidgetExplorer = lazy(() => import('./sections/WidgetExplorer'));

export function App() {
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
            See It In <span className="text-red-600">Action</span>
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Road Atlanta · Ferrari 296 GT3 · Recorded iRacing telemetry
          </p>
        </div>
        <DeferredPreview
          threshold={0.5}
          fallback={
            <a
              href="#preview"
              aria-label="View race preview"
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
            Loading widgets…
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
