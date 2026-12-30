import { useState } from 'react';
import {
  CaretRight,
  DownloadSimple,
  MagnifyingGlassPlus,
} from '@phosphor-icons/react';
import incidents from '../../../docs/assets/gantry-standings-incidents.png';
import graph from '../../../docs/assets/gantry-chart.png';
import stops from '../../../docs/assets/gantry-pit-stops.png';
import { corners } from './lapTraceCorners';
import { DeferredPreview } from '../components/DeferredPreview';
import { SiteHeading } from '../i18n/SiteTrans';
import { useSiteT } from '../i18n/siteLanguage';

const gantryViews = [
  {
    id: 'incidents',
    image: incidents,
  },
  {
    id: 'lapGraph',
    image: graph,
  },
  {
    id: 'pitStops',
    image: stops,
  },
];

const row =
  'grid items-center gap-7 border-t border-slate-800 py-10 lg:grid-cols-[2fr_3fr] lg:gap-14 lg:py-14';
const heading =
  'mb-3 text-2xl font-black uppercase tracking-tight text-white md:text-3xl';

function Gantry() {
  const t = useSiteT();
  const [view, setView] = useState(gantryViews[0]);
  return (
    <section id="gantry" aria-labelledby="gantry-title" className={row}>
      <div>
        <h2 id="gantry-title" className={heading}>
          <SiteHeading i18nKey="gantry.title" />
        </h2>
        <p>{t('gantry.description')}</p>
        <div
          className="mt-5 grid gap-1"
          role="group"
          aria-label={t('gantry.screenshots.ariaLabel')}
        >
          {gantryViews.map((item) => (
            <button
              type="button"
              key={item.id}
              aria-pressed={item === view}
              aria-controls="gantry-image"
              onClick={() => setView(item)}
              className="group grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 rounded-r-md border-l-2 border-slate-700 px-4 py-3 text-left hover:bg-slate-900 aria-pressed:border-red-500 aria-pressed:bg-slate-900"
            >
              <span className="font-bold text-white">
                {t(`gantry.${item.id}.title`)}
              </span>
              <CaretRight
                weight="bold"
                className="text-slate-500 group-aria-pressed:text-red-500"
              />
              <span className="col-span-2 text-sm leading-relaxed text-slate-400">
                {t(`gantry.${item.id}.description`)}
              </span>
            </button>
          ))}
        </div>
      </div>
      <a
        id="gantry-image"
        href={view.image}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t('screenshot.open.ariaLabel', {
          name: t(`gantry.${view.id}.title`),
        })}
        className="group flex flex-col gap-2"
      >
        <DeferredPreview fallback={<div className="aspect-[7/4]" />}>
          <img
            src={view.image}
            alt={t(`gantry.${view.id}.alt`)}
            className="aspect-[7/4] w-full rounded-lg border border-slate-700 bg-slate-900 object-contain"
          />
        </DeferredPreview>
        <span className="flex items-center justify-end gap-1.5 text-xs text-slate-400 group-hover:text-white">
          <MagnifyingGlassPlus size={16} /> {t('screenshot.viewFullSize')}
        </span>
      </a>
    </section>
  );
}

function LapTrace() {
  const t = useSiteT();
  const [corner, setCorner] = useState(corners[1]);

  return (
    <section id="lap-trace" aria-labelledby="lap-trace-title" className={row}>
      <div>
        <h2
          id="lap-trace-title"
          className="mb-3 text-sm font-black uppercase tracking-[0.16em] text-red-500"
        >
          {t('lapTrace.title')}
        </h2>
        <p className="mb-4 text-3xl font-black leading-tight tracking-tight text-white sm:text-4xl">
          {t('lapTrace.slogan')}
        </p>
        <p>{t('lapTrace.description')}</p>
        <div
          role="group"
          aria-label={t('lapTrace.corner.ariaLabel')}
          className="mt-6 flex gap-2"
        >
          {corners.map((item) => (
            <button
              type="button"
              key={item.name}
              aria-pressed={corner === item}
              aria-controls="lap-trace-demo"
              onClick={() => setCorner(item)}
              className="min-h-11 flex-1 cursor-pointer rounded-md border border-slate-700 px-1 text-sm font-bold text-slate-300 transition-colors hover:bg-slate-800 aria-pressed:border-red-500 aria-pressed:bg-red-600 aria-pressed:text-white sm:flex-none sm:px-5"
            >
              {t('lapTrace.turn', { number: item.name.slice(1) })}
            </button>
          ))}
        </div>
      </div>
      <DeferredPreview fallback={<div className="h-78 sm:h-88" />}>
        <iframe
          id="lap-trace-demo"
          title={t('lapTrace.demo.title')}
          className="block h-78 w-full rounded-xl border border-slate-700 bg-slate-900 sm:h-88"
          src={'/index-lap-trace.html#' + corner.name}
        />
      </DeferredPreview>
    </section>
  );
}

// Two complete rounds. Frame gaps use the maximum and count across both
// runs. The CSV also identifies the extra runs without a baseline.
const NO_OVERLAY = 'performance.noOverlay';
const setups = [NO_OVERLAY, 'irDashies', 'iOverlay', 'RaceLab'];
const metrics = [
  {
    group: 'performance.frameRate',
    rows: [
      {
        label: 'performance.averageFps',
        values: ['146.14', '145.39', '145.39', '145.08'],
      },
      {
        label: 'performance.low1',
        values: ['103.64', '103.47', '103.04', '103.23'],
      },
      {
        label: 'performance.low01',
        values: ['94.30', '94.01', '93.70', '93.61'],
      },
    ],
  },
  {
    group: 'performance.framePacing',
    rows: [
      {
        label: 'performance.longestGap',
        values: ['16.90 ms', '16.85 ms', '16.92 ms', '17.49 ms'],
      },
      { label: 'performance.gapsOver25', values: ['0', '0', '0', '0'] },
    ],
  },
  {
    group: 'performance.processes',
    rows: [
      { label: 'performance.cpu', values: ['—', '0.37%', '0.60%', '0.75%'] },
      { label: 'performance.gpu', values: ['—', '0.06%', '1.23%', '0.11%'] },
      { label: 'performance.ram', values: ['—', '349', '193', '1,105'] },
    ],
  },
];

function Performance() {
  const t = useSiteT();
  const setupName = (name: string) => (name === NO_OVERLAY ? t(name) : name);
  return (
    <section
      id="performance"
      aria-labelledby="performance-title"
      className="border-t border-slate-800 py-10 lg:py-14"
    >
      <div className="mb-5 flex items-center justify-between gap-1">
        <h2
          id="performance-title"
          className="text-xl font-black uppercase tracking-tight text-white min-[375px]:text-2xl md:text-3xl"
        >
          <SiteHeading i18nKey="performance.title" />
        </h2>
        <a
          href="/road-atlanta-benchmark-2026-12-20.csv"
          download
          aria-label={t('performance.download')}
          className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 text-sm font-bold text-slate-300 hover:text-white"
        >
          <DownloadSimple size={18} weight="bold" />
          <span className="hidden sm:inline">{t('performance.download')}</span>
        </a>
      </div>
      <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-900/60">
        <table className="hidden w-full text-center text-sm tabular-nums md:table">
          <caption className="sr-only">{t('performance.caption')}</caption>
          <thead className="text-slate-400">
            <tr className="border-b border-slate-800 text-xs font-semibold">
              <th
                rowSpan={2}
                scope="col"
                className="pl-4 text-left text-sm lg:pl-6"
              >
                {t('performance.setup')}
              </th>
              {metrics.map(({ group, rows }) => (
                <th
                  key={group}
                  scope="colgroup"
                  colSpan={rows.length}
                  className="border-l border-slate-800 bg-slate-900 py-3 text-slate-300"
                >
                  {t(group)}
                </th>
              ))}
            </tr>
            <tr className="text-xs lg:text-sm">
              {metrics.map(({ rows }) =>
                rows.map(({ label }, i) => (
                  <th
                    key={label}
                    scope="col"
                    className={
                      'px-1 py-3 font-medium ' +
                      (i === 0 ? 'border-l border-slate-800' : '')
                    }
                  >
                    {t(label)}
                  </th>
                ))
              )}
            </tr>
          </thead>
          <tbody>
            {setups.map((name, index) => (
              <tr
                key={name}
                className={
                  'border-t border-slate-800 ' +
                  (name === 'irDashies'
                    ? 'bg-red-500/10 font-bold text-white'
                    : '')
                }
              >
                <th scope="row" className="py-4 pl-4 text-left lg:pl-6">
                  {setupName(name)}
                </th>
                {metrics.map(({ rows }) =>
                  rows.map(({ label, values }, i) => (
                    <td
                      key={label}
                      className={i === 0 ? 'border-l border-slate-800' : ''}
                    >
                      {values[index]}
                    </td>
                  ))
                )}
              </tr>
            ))}
          </tbody>
        </table>
        {/* Transpose on phones so all metrics are visible without horizontal scrolling. */}
        <table className="w-full text-center text-[10px] tabular-nums min-[365px]:text-xs min-[480px]:text-sm md:hidden">
          <caption className="sr-only">{t('performance.caption')}</caption>
          <thead>
            <tr className="text-white">
              <th scope="col" className="py-3 pl-2 text-left">
                {t('performance.setup')}
              </th>
              {setups.map((name) => (
                <th
                  key={name}
                  scope="col"
                  className={name === 'irDashies' ? 'bg-red-500/10' : ''}
                >
                  {setupName(name)}
                </th>
              ))}
            </tr>
          </thead>
          {metrics.map(({ group, rows }) => (
            <tbody key={group}>
              <tr>
                <th
                  scope="rowgroup"
                  colSpan={5}
                  className="border-y border-slate-800 bg-slate-900 px-2 py-2 text-left text-xs font-bold text-slate-300"
                >
                  {t(group)}
                </th>
              </tr>
              {rows.map(({ label, values }) => (
                <tr key={label} className="border-t border-slate-800">
                  <th
                    scope="row"
                    className="py-2.5 pl-2 text-left font-medium text-slate-400"
                  >
                    {t(label)}
                  </th>
                  {values.map((value, i) => (
                    <td
                      key={setups[i]}
                      className={
                        setups[i] === 'irDashies'
                          ? 'bg-red-500/10 font-bold text-white'
                          : ''
                      }
                    >
                      {value}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
        <details className="group border-t border-slate-800 px-3 text-sm sm:px-6">
          <summary className="flex cursor-pointer list-none items-center justify-between py-3 font-semibold text-white [&::-webkit-details-marker]:hidden">
            {t('performance.method.title')}
            <CaretRight weight="bold" className="group-open:rotate-90" />
          </summary>
          <div className="max-w-4xl space-y-3 pb-5 text-sm leading-relaxed text-slate-300">
            <p>{t('performance.method.runs')}</p>
            <p>{t('performance.method.measurements')}</p>
            <p>{t('performance.method.apps')}</p>
            <p>{t('performance.method.sampling')}</p>
          </div>
        </details>
      </div>
    </section>
  );
}

export function RacingTools() {
  return (
    <>
      <Gantry />
      <LapTrace />
      <Performance />
    </>
  );
}
