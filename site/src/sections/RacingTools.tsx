import { lazy, useState } from 'react';
import {
  CaretRight,
  DownloadSimple,
  MagnifyingGlassPlus,
} from '@phosphor-icons/react';
import incidents from '../../../docs/assets/gantry-standings-incidents.png';
import graph from '../../../docs/assets/gantry-chart.png';
import stops from '../../../docs/assets/gantry-pit-stops.png';
import corners from './lapTraceCorners.json';
import { DeferredPreview } from '../components/DeferredPreview';

const LapTraceDemo = lazy(() => import('./LapTraceDemo'));

const gantryViews = [
  {
    name: 'Incident review',
    description:
      'Filter by driver or incident type. Jump to 5, 10 or 30 seconds before a recorded incident in an iRacing replay.',
    image: incidents,
    alt: 'Class standings beside the incident log with replay controls for each car',
  },
  {
    name: 'Lap graph',
    description:
      'Pin drivers to compare class positions, gaps to the leader or time gained and lost against the leader’s pace.',
    image: graph,
    alt: 'Gantry lap graph showing changes in class position from laps 8 to 29',
  },
  {
    name: 'Pit stops',
    description:
      'Review pit lane time, stationary time and driver changes. Compare average stint lengths and estimated next stops by team.',
    image: stops,
    alt: 'Pit stop log with pit lane times, stationary times and driver changes',
  },
];

const row =
  'grid items-center gap-7 border-t border-slate-800 py-10 lg:grid-cols-[2fr_3fr] lg:gap-14 lg:py-14';
const heading =
  'mb-3 text-2xl font-black uppercase tracking-tight text-white md:text-3xl';

function Gantry() {
  const [view, setView] = useState(gantryViews[0]);
  return (
    <section id="gantry" aria-labelledby="gantry-title" className={row}>
      <div>
        <h2 id="gantry-title" className={heading}>
          The <span className="text-red-600">Gantry</span>
        </h2>
        <p>
          Follow iRacing standings and incidents in a separate window. Compare
          each driver’s last three lap times with yours.
        </p>
        <div
          className="mt-5 grid gap-1"
          role="group"
          aria-label="Gantry screenshots"
        >
          {gantryViews.map((item) => (
            <button
              type="button"
              key={item.name}
              aria-pressed={item === view}
              aria-controls="gantry-image"
              onClick={() => setView(item)}
              className="group grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 rounded-r-md border-l-2 border-slate-700 px-4 py-3 text-left hover:bg-slate-900 aria-pressed:border-red-500 aria-pressed:bg-slate-900"
            >
              <span className="font-bold text-white">{item.name}</span>
              <CaretRight
                weight="bold"
                className="text-slate-500 group-aria-pressed:text-red-500"
              />
              <span className="col-span-2 text-sm leading-relaxed text-slate-400">
                {item.description}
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
        aria-label={'Open full-size screenshot of ' + view.name.toLowerCase()}
        className="group flex flex-col gap-2"
      >
        <img
          src={view.image}
          alt={view.alt}
          loading="lazy"
          className="aspect-[7/4] w-full rounded-lg border border-slate-700 bg-slate-900 object-contain"
        />
        <span className="flex items-center justify-end gap-1.5 text-xs text-slate-400 group-hover:text-white">
          <MagnifyingGlassPlus size={16} /> View full size
        </span>
      </a>
    </section>
  );
}

function LapTrace() {
  const [corner, setCorner] = useState(corners[1]);

  return (
    <section id="lap-trace" aria-labelledby="lap-trace-title" className={row}>
      <div>
        <h2
          id="lap-trace-title"
          className="mb-3 text-sm font-black uppercase tracking-[0.16em] text-red-500"
        >
          Lap Trace
        </h2>
        <p className="mb-4 text-3xl font-black leading-tight tracking-tight text-white sm:text-4xl">
          Beat your best lap.
        </p>
        <p>
          Compare your braking, throttle and gear changes with your fastest
          clean lap. Import an iRacing .ibt file or a faster lap from Garage 61
          as a CSV.
        </p>
        <p
          className="mt-4 border-l-2 border-red-500 pl-4 text-sm leading-relaxed text-slate-300"
          aria-live="polite"
        >
          {corner.name === 'T5'
            ? 'At Turn 5, the driver dropped to second gear on lap 3. On the best lap, they stayed in third and carried 18 km/h more through the corner.'
            : corner.name === 'T1'
              ? 'Both laps took Turn 1 in fourth gear. On the best lap, the driver got back to full throttle 26 metres sooner.'
              : 'At Turn 10A, the driver braked 18 metres later on the best lap. Peak brake input rose from 85% to 95%.'}
        </p>
        <div
          role="group"
          aria-label="Road Atlanta corner"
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
              Turn {item.name.slice(1)}
            </button>
          ))}
        </div>
      </div>
      <DeferredPreview
        id="lap-trace-demo"
        fallback={
          <div className="h-96 animate-pulse rounded-xl bg-slate-900 motion-reduce:animate-none" />
        }
      >
        <LapTraceDemo key={corner.name} corner={corner} />
      </DeferredPreview>
    </section>
  );
}

// Two complete rounds. Frame gaps use the maximum and count across both
// runs. The CSV also identifies the extra runs without a baseline.
const setups = ['No overlay', 'irDashies', 'iOverlay', 'RaceLab'];
const metrics = [
  {
    group: 'iRacing frame rate',
    rows: [
      { label: 'Avg FPS', values: ['146.14', '145.39', '145.39', '145.08'] },
      { label: '1% low', values: ['103.64', '103.47', '103.04', '103.23'] },
      { label: '0.1% low', values: ['94.30', '94.01', '93.70', '93.61'] },
    ],
  },
  {
    group: 'Frame pacing · PresentMon',
    rows: [
      {
        label: 'Longest gap',
        values: ['16.90 ms', '16.85 ms', '16.92 ms', '17.49 ms'],
      },
      { label: 'Gaps > 25 ms', values: ['0', '0', '0', '0'] },
    ],
  },
  {
    group: 'Overlay processes',
    rows: [
      { label: 'CPU', values: ['—', '0.37%', '0.60%', '0.75%'] },
      { label: 'GPU 3D', values: ['—', '0.06%', '1.23%', '0.11%'] },
      { label: 'RAM (MiB)', values: ['—', '349', '193', '1,105'] },
    ],
  },
];

function Performance() {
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
          iRacing <span className="text-red-600">Performance</span>
        </h2>
        <a
          href="/road-atlanta-benchmark-2026-12-20.csv"
          download
          aria-label="Download run data (CSV)"
          className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 text-sm font-bold text-slate-300 hover:text-white"
        >
          <DownloadSimple size={18} weight="bold" />
          <span className="hidden sm:inline">Download run data (CSV)</span>
        </a>
      </div>
      <div className="overflow-hidden rounded-lg border border-slate-800 bg-slate-900/60">
        <table className="hidden w-full text-center text-sm tabular-nums md:table">
          <caption className="sr-only">
            Road Atlanta · Free overlay comparison
          </caption>
          <thead className="text-slate-400">
            <tr className="border-b border-slate-800 text-xs font-semibold">
              <th
                rowSpan={2}
                scope="col"
                className="pl-4 text-left text-sm lg:pl-6"
              >
                Setup
              </th>
              {metrics.map(({ group, rows }) => (
                <th
                  key={group}
                  scope="colgroup"
                  colSpan={rows.length}
                  className="border-l border-slate-800 bg-slate-900 py-3 text-slate-300"
                >
                  {group}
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
                    {label}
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
                  {name}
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
          <caption className="sr-only">
            Road Atlanta · Free overlay comparison
          </caption>
          <thead>
            <tr className="text-white">
              <th scope="col" className="py-3 pl-2 text-left">
                Setup
              </th>
              {setups.map((name) => (
                <th
                  key={name}
                  scope="col"
                  className={name === 'irDashies' ? 'bg-red-500/10' : ''}
                >
                  {name}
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
                  {group}
                </th>
              </tr>
              {rows.map(({ label, values }) => (
                <tr key={label} className="border-t border-slate-800">
                  <th
                    scope="row"
                    className="py-2.5 pl-2 text-left font-medium text-slate-400"
                  >
                    {label}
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
            Test setup and limitations
            <CaretRight weight="bold" className="group-open:rotate-90" />
          </summary>
          <div className="max-w-4xl space-y-3 pb-5 text-sm leading-relaxed text-slate-300">
            <p>
              Road Atlanta · 20 Dec 2026 · Ryzen 7 9800X3D · RTX 5070 Ti · 7680
              × 1440 · uncapped FPS · 60 Hz display. We used the same
              seven-minute replay and camera twice per setup, excluding the
              first 30 seconds of each run.
            </p>
            <p>
              PresentMon measured the time between displayed frames. The table
              shows the longest gap and the total number over 25 ms across both
              runs. FPS and resource use are averages. The lows use the mean
              frame time of the slowest 1% and 0.1% of frame submissions.
            </p>
            <p>
              We ran one free app at a time. irDashies 3.2.0 and iOverlay 2.0.1
              showed 11 standings rows and nine relative rows. RaceLab 8.6.1
              showed 13 and seven, with different columns and window sizes.
            </p>
            <p>
              We sampled total CPU share, 3D GPU use and private working set
              every two seconds and logged background apps separately. A third
              pass after restarting the apps had no matching baseline. Private
              RAM averaged 306 MiB for irDashies, 194 MiB for iOverlay and 544
              MiB for RaceLab. The CSV includes these extra runs.
            </p>
          </div>
        </details>
      </div>
    </section>
  );
}

export function RacingTools() {
  return (
    <div className="mx-auto mt-6 max-w-[84rem] px-4 text-base leading-relaxed text-slate-300 sm:px-6">
      <Gantry />
      <LapTrace />
      <Performance />
    </div>
  );
}
