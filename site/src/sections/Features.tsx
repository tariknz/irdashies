import { useState } from 'react';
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
} from '@phosphor-icons/react';
import lapTimer from '../../../docs/assets/laptimer.png';
import league from '../assets/features/league.png';
import profiles from '../assets/features/profiles.png';
import themes from '../assets/features/themes.png';
import obs from '../assets/features/obs.png';
import keys from '../assets/features/keys.png';
import setup from '../assets/features/setup.png';
import tags from '../assets/features/tags.png';

const features = [
  {
    title: 'League Mode',
    icon: Trophy,
    description:
      'Create custom classes, assign drivers by rule and show nicknames across overlays.',
    image: league,
    alt: 'League settings with Sunday Cup selected and Pro and Am classes',
  },
  {
    title: 'Profiles',
    icon: UserCircleGear,
    description:
      'Switch profiles automatically for practice, qualifying, racing and spotting.',
    image: profiles,
    alt: 'Default and Endurance profiles with layout switching controls',
  },
  {
    title: 'Appearance',
    icon: Palette,
    description:
      'Set fonts, text size, background colours and highlights for your overlays.',
    image: themes,
    alt: 'Font size preview, compact mode, black theme and red highlight settings',
  },
  {
    title: 'Driver Tags',
    icon: Tag,
    description:
      'Mark drivers with custom colours and icons in Standings and Relative.',
    image: tags,
    alt: 'Default driver tags and custom groups for teammates and league drivers',
  },
  {
    title: 'Setup Comparison',
    icon: Wrench,
    description:
      'Save iRacing setup snapshots and compare the settings that changed between runs.',
    image: setup,
    alt: 'Three setup snapshots with changes in tyre pressure and temperature highlighted',
  },
  {
    title: 'VR with OpenKneeboard',
    icon: VirtualReality,
    description: (
      <>
        See live overlays in your headset, even if you hide them on your
        monitor. No OBS setup required.
        <a
          href="https://openkneeboard.com/"
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 flex w-fit items-center gap-1 font-bold text-slate-200 hover:text-white"
        >
          Get OpenKneeboard <ArrowUpRight weight="bold" />
        </a>
      </>
    ),
    preview: <OpenKneeboardPreview />,
  },
  {
    title: 'OBS & Streamlabs',
    icon: Monitor,
    description:
      'Add your profile URL as a browser source and arrange stream overlays separately from your desktop layout.',
    image: obs,
    alt: 'Profile browser source addresses and Copy for OBS button',
  },
  {
    title: 'Key Bindings',
    icon: Keyboard,
    description:
      'Bind keyboard shortcuts or wheel buttons to toggle widgets, edit layouts and switch profiles.',
    image: keys,
    alt: 'Keyboard shortcuts for editing the layout and switching profiles',
  },
];

function OpenKneeboardPreview() {
  return (
    <div className="overflow-hidden rounded-lg border border-slate-700 bg-slate-900">
      <div className="p-4 sm:p-6">
        <h3 className="font-bold text-white">Set up OpenKneeboard</h3>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm marker:font-bold marker:text-red-400">
          <li className="pl-1">
            With irDashies running, open{' '}
            <code className="text-white select-all">http://localhost:3000</code>{' '}
            in your browser and copy a link under{' '}
            <strong>Single widgets</strong>.
          </li>
          <li className="pl-1">
            In OpenKneeboard, go to <strong>Settings → Tabs</strong>, add a{' '}
            <strong>Web Dashboard</strong> tab and paste the link.
          </li>
          <li className="pl-1">
            Use <strong>Settings → VR</strong> to size and position the overlay
            in your cockpit.
          </li>
        </ol>
        <details className="mt-3 text-sm text-slate-400">
          <summary className="cursor-pointer hover:text-white">
            Can’t open the widget list?
          </summary>
          <p className="mt-2">
            Check that Enable Web Server is on in irDashies under Settings →
            General. Restart irDashies if you turn it on. If the localhost URL
            under Tools → Profiles shows a different port, use it in place of
            3000.
          </p>
        </details>
      </div>
      <div className="relative">
        <img src="/road-atlanta.jpg" alt="" className="aspect-video w-full" />
        <img
          src={lapTimer}
          alt="Example of the Lap Timer overlay on the right side of the cockpit at Road Atlanta"
          className="absolute right-[5%] bottom-[8%] w-[26%] rounded-md shadow-lg"
        />
      </div>
    </div>
  );
}

export function Features() {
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
          Additional <span className="text-red-600">Features</span>
        </h2>
        {selected.image && (
          <a
            href={selected.image}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={'Open full-size screenshot of ' + selected.title}
            className="flex min-h-11 min-w-11 items-center justify-center gap-2 text-sm font-bold text-slate-300 transition-colors hover:text-white"
          >
            <MagnifyingGlassPlus size={18} weight="bold" />
            <span className="hidden sm:inline">View full size</span>
          </a>
        )}
      </div>
      <div className="grid items-start gap-4 md:grid-cols-[13rem_minmax(0,1fr)] md:gap-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-10">
        <div>
          <div
            className="hidden gap-1 md:grid"
            role="group"
            aria-label="Additional features"
          >
            {features.map((feature) => (
              <button
                type="button"
                key={feature.title}
                aria-pressed={selected === feature}
                aria-controls="feature-preview"
                onClick={() => setSelected(feature)}
                className="group flex cursor-pointer items-center gap-3 rounded-md border border-transparent px-3 py-2 text-left text-sm font-semibold text-slate-300 transition-colors hover:bg-slate-900 hover:text-white focus-visible:outline-red-500 aria-pressed:border-red-500/30 aria-pressed:bg-red-500/10 aria-pressed:text-white"
              >
                <feature.icon
                  size={17}
                  className="shrink-0 text-slate-400 group-aria-pressed:text-red-500"
                />
                {feature.title}
              </button>
            ))}
          </div>
          <label className="relative flex items-center md:hidden">
            <selected.icon
              size={18}
              className="pointer-events-none absolute left-3 text-red-500"
            />
            <select
              aria-label="Feature"
              aria-controls="feature-preview"
              value={selected.title}
              onChange={(event) =>
                setSelected(features[event.currentTarget.selectedIndex])
              }
              className="min-h-11 w-full appearance-none rounded-md border border-slate-700 bg-slate-900 px-10 text-base font-bold text-white"
            >
              {features.map(({ title }) => (
                <option key={title}>{title}</option>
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
            {selected.description}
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
                alt={selected.alt}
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
