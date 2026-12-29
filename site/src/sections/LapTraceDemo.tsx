import { memo, Suspense, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Pause, Play } from '@phosphor-icons/react';
import { DashboardProvider, useLapTraceStore } from '@irdashies/context';
import {
  defaultDashboard,
  lapTraceTreeFromLegacy,
  LAP_TRACE_SCHEMA_VERSION,
} from '@irdashies/types';
import { LanguageProvider } from '@irdashies/i18n';
import { startPreviewLanguage } from '@irdashies/frontend/i18n/previewLanguage';
import { windowLanguage } from '@irdashies/frontend/i18n/windowLanguage';
import { LapTrace } from '@irdashies/frontend/components/LapTrace/LapTrace';
import { createPreviewDashboardBridge } from '@irdashies/domain/widgetPreview/dashboardBridge';
import { createPreviewFrameBridge } from '@irdashies/domain/widgetPreview/frameBridge';
import { SampleBuffer } from '@irdashies/shared/lapTrace/lapSamples';
import { DashboardReady } from '../components/DashboardReady';
import { siteLanguage, useSiteT } from '../i18n/siteLanguage';
import { WidgetFrame } from './PreviewWidgetItem';
import { corners } from './lapTraceCorners';
import { best, driver } from './lapTraceLaps.json';
import '../theme.css';

// The frame owns its lap store and channel bridge so scrubbing cannot move
// the race preview or change the widget explorer's reference.
const channels = createPreviewFrameBridge(() => undefined);
window.channelBridge = channels.bridge;
const { bridge } = createPreviewDashboardBridge(defaultDashboard, {
  demoMode: false,
  simulator: 'iracing',
});
const TRACK = 'Road Atlanta';
const CAR = 'BMW M4 GT3';
const trackLengthM = 4056.9;
const stepM = 2.5;
const lastIndex = 500 / stepM;
const startIndex = 96;

// Road Atlanta, BMW M4 GT3, laps 3 and 7. The distance samples store time
// in ms, pedals in thousandths and speed in cm/s.
function fill(buffer: SampleBuffer, lap: typeof driver) {
  lap.ms.forEach((ms, i) =>
    buffer.push(
      i * stepM,
      ms / 1000,
      lap.throttle[i] / 1000,
      lap.brake[i] / 1000,
      lap.speed[i] / 100,
      lap.gear[i],
      lap.abs[i]
    )
  );
}

async function seedLaps() {
  const store = useLapTraceStore.getState();
  await store.initialize(undefined, 127, 'Full', 'bmwm4gt3', trackLengthM);
  const active = useLapTraceStore.getState().activeLap;
  if (!active) throw new Error('Could not initialize Lap Trace');
  fill(active.samples, driver);
  const reference = new SampleBuffer(best.ms.length);
  fill(reference, best);
  store.showDemoReference({
    schemaVersion: LAP_TRACE_SCHEMA_VERSION,
    // eslint-disable-next-line architecture/translated-ui-text -- the widget words it by the kind of lap
    source: { kind: 'best', label: 'Personal best', importedAt: 0 },
    trackId: 127,
    trackConfigName: 'Full',
    carPath: 'bmwm4gt3',
    trackLengthM,
    lapTimeSec: 79.913,
    recordedAt: 0,
    samples: reference.toRecordSamples(),
  });
}

const layoutTree = lapTraceTreeFromLegacy({});
const TraceWidget = memo(function TraceWidget() {
  return (
    <WidgetFrame>
      <LapTrace
        layoutTree={layoutTree}
        showOnlyWhenOnTrack={false}
        referenceFilled
        background={{ opacity: 0 }}
      />
    </WidgetFrame>
  );
});

function Circuit({ start, position }: { start: number; position: number }) {
  return (
    <svg
      viewBox="-3 -3 190 116"
      aria-hidden="true"
      className="w-12 min-[375px]:w-16 sm:w-20"
    >
      <path
        id="lap-circuit"
        pathLength="4056.9"
        d="M176 33V72Q176 85 162 87C152 88 146 82 136 85S126 79 117 80S97 89 89 78Q78 79 72 74Q70 72 66 75L29 97Q14 110 7 94Q4 87 13 83L44 66L81 37Q90 29 101 25L129 17Q134 16 135 9Q136 5 142 6Q156 3 163 10L173 17Q176 20 176 26Z"

        strokeLinejoin="round"
        fill="none"
      />
      <use href="#lap-circuit" strokeWidth="4.5" stroke="#94a3b8" />
      <use
        href="#lap-circuit"
        stroke="#ff515b"
        strokeWidth="6"
        strokeDasharray="500 4057"
        strokeDashoffset={-start}
      />
      <use
        href="#lap-circuit"
        stroke="white"
        strokeWidth="13"
        strokeLinecap="round"
        strokeDasharray="0.1 4057"
        strokeDashoffset={-(start + position * stepM)}
      />
    </svg>
  );
}

type Corner = (typeof corners)[number];
function usePlayback(corner: Corner) {
  const offset = Math.round(corner.startM / stepM);
  const panel = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(
    () => !matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  const [visible, setVisible] = useState(false);
  const [position, setPosition] = useState(startIndex);
  const elapsed = useRef(driver.ms[offset + startIndex]);

  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    let onScreen = !window.IntersectionObserver;
    const sync = () => {
      const active = onScreen && !document.hidden;
      setVisible(active);
    };
    const observer =
      window.IntersectionObserver &&
      new IntersectionObserver(([entry]) => {
        onScreen = entry.isIntersecting;
        sync();
      });
    observer?.observe(element);
    document.addEventListener('visibilitychange', sync);
    sync();
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  useEffect(() => {
    if (!playing || !visible) return;
    let last = performance.now();
    let request: number;
    const ms = driver.ms;
    const start = ms[offset];
    const duration = ms[offset + lastIndex] - start;
    const tick = (now: number) => {
      request = requestAnimationFrame(tick);
      if (now - last < 1000 / 30) return;
      elapsed.current =
        start + ((elapsed.current - start + now - last) % duration);
      last = now;
      let i = offset;
      while (i < offset + lastIndex - 1 && ms[i + 1] <= elapsed.current) i++;
      setPosition(i - offset + (elapsed.current - ms[i]) / (ms[i + 1] - ms[i]));
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [offset, playing, visible]);

  function toggle() {
    setPlaying(!playing);
  }

  function seek(index: number) {
    setPlaying(false);
    elapsed.current = driver.ms[offset + index];
    setPosition(index);
  }

  const index = offset + Math.round(position);
  useEffect(() => {
    channels.receive('lap-trace.sample', {
      lapDistPct: ((offset + position) * stepM) / trackLengthM,
      sessionTime: driver.ms[index] / 1000,
      throttle: driver.throttle[index] / 1000,
      brake: driver.brake[index] / 1000,
      speed: driver.speed[index] / 100,
      gear: driver.gear[index],
      brakeAbsActive: !!driver.abs[index],
      onPitRoad: false,
      isOnTrack: true,
      sessionNum: 0,
      lastLapTime: 0,
      lapCompleted: 2,
      incidentCount: 0,
      simLapInvalidated: false,
      offTrack: false,
      trackLimitsPoints: 0,
      version: index,
    });
  }, [index, offset, position]);
  return { panel, playing, position, index, toggle, seek };
}

function LapTraceDemo({ corner }: { corner: Corner }) {
  const { panel, playing, position, index, toggle, seek } = usePlayback(corner);
  const t = useSiteT();
  const gear = driver.gear[index];
  const speed = Math.round(driver.speed[index] * 0.036);
  return (
    <div
      ref={panel}
      className="flex h-dvh flex-col gap-3 bg-slate-900 px-3 py-2 text-white tabular-nums sm:px-5 sm:pt-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-[375px]:gap-3">
          <Circuit start={corner.startM} position={position} />
          <div>
            <h3 className="text-sm font-bold sm:text-lg">{TRACK}</h3>
            <p className="text-xs text-slate-400 sm:text-sm">{CAR}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 sm:gap-4">
          <span className="whitespace-nowrap text-xl font-bold sm:text-3xl">
            {speed}{' '}
            <span className="text-xs font-medium text-slate-400 sm:text-sm">
              km/h
            </span>
          </span>
          <span
            aria-label={t('lapTrace.gear.ariaLabel', { gear })}
            className="grid size-8 place-content-center rounded-md border border-slate-600 bg-slate-800 text-lg font-bold sm:size-10 sm:text-2xl"
          >
            {gear}
          </span>
        </div>
      </div>
      <div className="min-h-0 flex-1 rounded-md border border-slate-700 bg-slate-950 p-1 sm:p-2">
        <Suspense>
          <TraceWidget />
        </Suspense>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label={t(playing ? 'lapTrace.pause' : 'lapTrace.play')}
          onClick={toggle}
          className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-md bg-slate-800 hover:bg-slate-700"
        >
          {playing ? (
            <Pause size={18} weight="fill" />
          ) : (
            <Play size={18} weight="fill" />
          )}
        </button>
        <input
          type="range"
          min="0"
          max={lastIndex}
          value={Math.round(position)}
          onChange={(e) => seek(e.currentTarget.valueAsNumber)}
          aria-label={t('lapTrace.position.ariaLabel')}
          aria-valuetext={t('lapTrace.position.value', {
            distance: Math.round(position * stepM),
            speed,
            gear,
          })}
          className="h-1.5 min-w-0 flex-1 cursor-pointer accent-red-500"
        />
        <span className="whitespace-nowrap text-xs text-slate-300 sm:text-sm">
          {t('lapTrace.lap', { lap: 3, time: '1:21.260' })}
        </span>
      </div>
    </div>
  );
}

/** The page that holds this frame gives the language, now and later. */
async function followPage() {
  if (window.parent === window) return;
  const follow = () =>
    siteLanguage.setLanguage(windowLanguage.getSnapshot().language);
  // First, so a change while the texts load is not missed.
  windowLanguage.subscribe(() => void follow());
  await startPreviewLanguage();
  await follow();
}

const root = document.getElementById('root');
if (root) {
  const app = createRoot(root);
  const render = () => {
    const corner =
      corners.find(({ name }) => name === location.hash.slice(1)) ?? corners[1];
    app.render(
      <LanguageProvider>
        <DashboardProvider bridge={bridge}>
          <DashboardReady>
            <LapTraceDemo key={corner.name} corner={corner} />
          </DashboardReady>
        </DashboardProvider>
      </LanguageProvider>
    );
  };
  void Promise.all([seedLaps(), followPage()]).then(() => {
    render();
    window.addEventListener('hashchange', render);
  });
}
