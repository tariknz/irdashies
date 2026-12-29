import { useState, type ReactNode } from 'react';
import {
  ArrowUpRight,
  CaretDown,
  Keyboard,
  MagnifyingGlassPlus,
  Monitor,
  Palette,
  Tag,
  Trophy,
  UserCircleGear,
  VirtualReality,
  Wrench,
  type Icon,
} from '@phosphor-icons/react';
import { SiteHeading, SiteTrans } from '../i18n/SiteTrans';
import { useSiteT } from '../i18n/siteLanguage';
import lapTimer from '../../../docs/assets/laptimer.png';
import league from '../assets/features/league.png';
import profiles from '../assets/features/profiles.png';
import themes from '../assets/features/themes.png';
import obs from '../assets/features/obs.png';
import keys from '../assets/features/keys.png';
import setup from '../assets/features/setup.png';
import tags from '../assets/features/tags.png';

/** Their texts are `features.<id>.title`, `.description` and `.alt`. */
const features: readonly {
  id: string;
  icon: Icon;
  image?: string;
  preview?: ReactNode;
  link?: { href: string; label: string };
}[] = [
  { id: 'league', icon: Trophy, image: league },
  { id: 'profiles', icon: UserCircleGear, image: profiles },
  { id: 'appearance', icon: Palette, image: themes },
  { id: 'driverTags', icon: Tag, image: tags },
  { id: 'setupComparison', icon: Wrench, image: setup },
  {
    id: 'vr',
    icon: VirtualReality,
    preview: <OpenKneeboardPreview />,
    link: { href: 'https://openkneeboard.com/', label: 'openKneeboard.get' },
  },
  { id: 'obs', icon: Monitor, image: obs },
  { id: 'keyBindings', icon: Keyboard, image: keys },
];

const BOLD = { 1: <strong />, 2: <strong /> };
const ADDRESS_AND_BOLD = {
  1: <code className="text-white select-all" />,
  2: <strong />,
};

function OpenKneeboardPreview() {
  const t = useSiteT();
  return (
    <div className="overflow-hidden rounded-lg border border-slate-700 bg-slate-900">
      <div className="p-4 sm:p-6">
        <h3 className="font-bold text-white">{t('openKneeboard.title')}</h3>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm marker:font-bold marker:text-red-400">
          <li className="pl-1">
            <SiteTrans
              i18nKey="openKneeboard.step.copyLink"
              components={ADDRESS_AND_BOLD}
            />
          </li>
          <li className="pl-1">
            <SiteTrans i18nKey="openKneeboard.step.addTab" components={BOLD} />
          </li>
          <li className="pl-1">
            <SiteTrans
              i18nKey="openKneeboard.step.position"
              components={BOLD}
            />
          </li>
        </ol>
        <details className="mt-3 text-sm text-slate-400">
          <summary className="cursor-pointer hover:text-white">
            {t('openKneeboard.help.title')}
          </summary>
          <p className="mt-2">{t('openKneeboard.help.description')}</p>
        </details>
      </div>
      <div className="relative">
        <img src="/road-atlanta.jpg" alt="" className="aspect-video w-full" />
        <img
          src={lapTimer}
          alt={t('openKneeboard.example.alt')}
          className="absolute right-[5%] bottom-[8%] w-[26%] rounded-md shadow-lg"
        />
      </div>
    </div>
  );
}

export function Features() {
  const t = useSiteT();
  const [selected, setSelected] = useState(features[0]);
  return (
    <section
      aria-labelledby="features-title"
      className="border-t border-slate-800 py-10 lg:py-14"
    >
      <div className="mb-5 flex min-h-11 items-center justify-between gap-2">
        <h2
          id="features-title"
          className="text-2xl font-black uppercase tracking-tight text-white md:text-3xl"
        >
          <SiteHeading i18nKey="features.title" />
        </h2>
        {selected.image && (
          <a
            href={selected.image}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t('screenshot.open.ariaLabel', {
              name: t(`features.${selected.id}.title`),
            })}
            className="flex min-h-11 min-w-11 items-center justify-center gap-2 text-sm font-bold text-slate-300 transition-colors hover:text-white"
          >
            <MagnifyingGlassPlus size={18} weight="bold" />
            <span className="hidden sm:inline">
              {t('screenshot.viewFullSize')}
            </span>
          </a>
        )}
      </div>
      <div className="grid items-start gap-4 md:grid-cols-[13rem_minmax(0,1fr)] md:gap-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-10">
        <div>
          <div
            className="hidden gap-1 md:grid"
            role="group"
            aria-label={t('features.list.ariaLabel')}
          >
            {features.map((feature) => (
              <button
                type="button"
                key={feature.id}
                aria-pressed={selected === feature}
                aria-controls="feature-preview"
                onClick={() => setSelected(feature)}
                className="group flex cursor-pointer items-center gap-3 rounded-md border border-transparent px-3 py-2 text-left text-sm font-semibold text-slate-300 transition-colors hover:bg-slate-900 hover:text-white focus-visible:outline-red-500 aria-pressed:border-red-500/30 aria-pressed:bg-red-500/10 aria-pressed:text-white"
              >
                <feature.icon
                  size={17}
                  className="shrink-0 text-slate-400 group-aria-pressed:text-red-500"
                />
                {t(`features.${feature.id}.title`)}
              </button>
            ))}
          </div>
          <label className="relative flex items-center md:hidden">
            <selected.icon
              size={18}
              className="pointer-events-none absolute left-3 text-red-500"
            />
            <select
              aria-label={t('features.select.ariaLabel')}
              aria-controls="feature-preview"
              value={selected.id}
              onChange={(event) =>
                setSelected(features[event.currentTarget.selectedIndex])
              }
              className="min-h-11 w-full appearance-none rounded-md border border-slate-700 bg-slate-900 px-10 text-base font-bold text-white"
            >
              {features.map(({ id }) => (
                <option key={id} value={id}>
                  {t(`features.${id}.title`)}
                </option>
              ))}
            </select>
            <CaretDown
              size={16}
              className="pointer-events-none absolute right-3"
            />
          </label>
          <p
            aria-live="polite"
            className="mt-3 text-sm leading-relaxed text-slate-400 md:mt-5 md:border-t md:border-slate-800 md:pt-4"
          >
            {t(`features.${selected.id}.description`)}
            {selected.link && (
              <a
                href={selected.link.href}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 flex w-fit items-center gap-1 font-bold text-slate-200 hover:text-white"
              >
                {t(selected.link.label)} <ArrowUpRight weight="bold" />
              </a>
            )}
          </p>
        </div>
        <div id="feature-preview">
          {selected.preview ?? (
            <a
              href={selected.image}
              target="_blank"
              rel="noopener noreferrer"
              className="block overflow-hidden rounded-lg border border-slate-700 transition-colors hover:border-slate-500 focus-visible:outline-red-500"
            >
              <img
                src={selected.image}
                alt={t(`features.${selected.id}.alt`)}
                width={980}
                height={720}
                loading="lazy"
                className="h-auto w-full"
              />
            </a>
          )}
        </div>
      </div>
    </section>
  );
}
