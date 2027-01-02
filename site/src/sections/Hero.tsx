import { useEffect, useMemo, useState } from 'react';
import { DownloadSimple, CaretDown } from '@phosphor-icons/react';
import { trackSiteEvent } from '../utils/siteAnalytics';
import { SiteTrans } from '../i18n/SiteTrans';
import { useSiteT } from '../i18n/siteLanguage';

const SPEED_LINE_WIDTHS = [112, 167, 93, 185, 140, 158];

const RELEASES_PAGE_URL = 'https://github.com/tariknz/irdashies/releases';
const LATEST_RELEASE_API_URL =
  'https://api.github.com/repos/tariknz/irdashies/releases/latest';
const DOWNLOAD_URL_CACHE_KEY = 'irdashies:latest-setup-url';
const RELEASE_VERSION_CACHE_KEY = 'irdashies:latest-release-version';

const SUPPORT_LINK = {
  1: (
    <a
      href="https://github.com/tariknz/irdashies#supported-simulators"
      target="_blank"
      rel="noopener noreferrer"
      className="underline underline-offset-4 hover:text-white"
    />
  ),
};

function readCachedValue(key: string) {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function useLatestRelease() {
  const [url, setUrl] = useState<string>(() => {
    return readCachedValue(DOWNLOAD_URL_CACHE_KEY) ?? RELEASES_PAGE_URL;
  });
  const [version, setVersion] = useState<string | null>(() =>
    readCachedValue(RELEASE_VERSION_CACHE_KEY)
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(LATEST_RELEASE_API_URL);
        if (!res.ok) return;
        const data: {
          tag_name?: string;
          assets?: { name: string; browser_download_url: string }[];
        } = await res.json();
        const setup = data.assets?.find((a) => a.name.endsWith('.Setup.exe'));
        if (!setup || cancelled) return;
        setUrl(setup.browser_download_url);
        setVersion(data.tag_name ?? null);
        window.sessionStorage.setItem(
          DOWNLOAD_URL_CACHE_KEY,
          setup.browser_download_url
        );
        if (data.tag_name) {
          window.sessionStorage.setItem(
            RELEASE_VERSION_CACHE_KEY,
            data.tag_name
          );
        }
      } catch {
        // Keep fallback URL.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return { url, version };
}

export function Hero() {
  const speedLineWidths = useMemo(() => SPEED_LINE_WIDTHS, []);
  const { url: downloadUrl, version } = useLatestRelease();
  const t = useSiteT();

  return (
    <section className="relative min-h-[600px] sm:min-h-[70vh] py-20 flex items-center justify-center overflow-hidden">
      {/* Hero background image */}
      <div
        className="absolute inset-0 bg-cover bg-center bg-no-repeat opacity-30 blur-[0.5px] scale-125"
        style={{ backgroundImage: 'url(/hero-bg.webp)' }}
      />
      {/* Dark gradient overlay to blend into page */}
      <div className="absolute inset-0 bg-gradient-to-b from-slate-950/60 via-transparent to-slate-950" />

      {/* Racing stripe background */}
      <div className="absolute inset-0 racing-stripe" />

      {/* Speed lines */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none motion-reduce:hidden">
        {speedLineWidths.map((width, i) => (
          <div
            key={width}
            className="absolute h-px bg-gradient-to-r from-transparent via-white/20 to-transparent"
            style={{
              top: `${15 + i * 14}%`,
              width: `${width}px`,
              animation: `speed-line ${2.5 + i * 0.7}s linear infinite`,
              animationDelay: `${i * 0.8}s`,
            }}
          />
        ))}
      </div>

      {/* Diagonal cut bottom edge */}
      <div
        className="absolute bottom-0 left-0 right-0 h-24 bg-slate-950"
        style={{
          clipPath: 'polygon(0 100%, 100% 0, 100% 100%)',
        }}
      />

      <div className="relative z-10 max-w-4xl mx-auto px-6 text-center">
        {/* Logo */}
        <div className="mb-8">
          <img
            src="/logo.svg"
            alt="irDashies"
            className="w-32 h-32 mx-auto mb-6"
          />
          <h1 className="text-5xl md:text-7xl font-black tracking-tight leading-none mb-2">
            ir<span className="text-red-600">Dashies</span>
          </h1>
        </div>

        {/* Tagline */}
        <p className="text-base text-slate-300 mb-3 max-w-xl mx-auto">
          {t('hero.tagline')}
        </p>
        <p className="text-sm text-slate-400 mb-8">
          <SiteTrans i18nKey="hero.lmuBeta" components={SUPPORT_LINK} />
        </p>

        {/* CTAs */}
        <div className="flex flex-col items-center gap-2">
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
            <a
              href={downloadUrl}
              onClick={() =>
                trackSiteEvent('download_clicked', {
                  destination:
                    downloadUrl === RELEASES_PAGE_URL
                      ? 'releases'
                      : 'installer',
                })
              }
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-8 py-3 bg-red-600 hover:bg-red-700 text-white font-bold uppercase tracking-wide text-sm rounded-sm transition-colors"
            >
              <DownloadSimple size={20} weight="bold" />
              {t('hero.download')}
            </a>
            <a
              href="#preview"
              className="inline-flex items-center gap-2 px-8 py-3 border border-slate-600 hover:border-slate-400 text-slate-300 hover:text-white font-bold uppercase tracking-wide text-sm rounded-sm transition-colors"
            >
              {t('hero.seeItInAction')}
              <CaretDown size={16} weight="bold" />
            </a>
          </div>
          <p className="text-sm text-slate-400 mt-2">
            <a
              href={RELEASES_PAGE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-white underline underline-offset-4 transition-colors"
            >
              {version ?? t('hero.releaseNotes')}
            </a>
            {' · '}
            {t('hero.automaticUpdates')}
          </p>
        </div>
      </div>
    </section>
  );
}
