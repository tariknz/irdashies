import {
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  useTrackStateSelector,
  ReferenceStoreProvider,
} from '@irdashies/context';
import { Play } from '@phosphor-icons/react';
import { SectorTimingUpdater } from '@irdashies/frontend/context/SectorTimingStore/SectorTimingUpdater';
import { LapTraceUpdater } from '@irdashies/frontend/components/OverlayContainer/LapTraceUpdater';
import { WidgetErrorBoundary } from '../components/WidgetErrorBoundary';
import { LivePreviewProvider } from '../utils/mockSetup';
import {
  createRaceSource,
  INCIDENT_START,
  RACE_DURATION,
  loadRecording,
  type Recording,
} from '../utils/raceRecording';

// Keep placeholder values out of view until the first sample after a cut.
function RaceOverlay({ children }: { children: ReactNode }) {
  const ready = useTrackStateSelector((state) => state.sessionTime > 0);
  return (
    <div
      className="pointer-events-none absolute inset-0"
      style={{ visibility: ready ? 'visible' : 'hidden' }}
    >
      {children}
    </div>
  );
}

function useRacePlayback(
  video: HTMLVideoElement | null,
  recording?: Recording
) {
  const [playback, setPlayback] = useState<{
    source: ReturnType<typeof createRaceSource>;
    generation: number;
  }>();
  useEffect(() => {
    if (!video || !recording) return;
    let active: ReturnType<typeof createRaceSource> | undefined;
    let index = -1;
    let generation = 0;
    let lastTime = -1;
    let animation = 0;
    const sync = () => {
      cancelAnimationFrame(animation);
      if (video.seeking || (!active && video.paused)) return;
      const time = video.currentTime;
      const next = time >= INCIDENT_START ? 1 : 0;
      if (
        !active ||
        next !== index ||
        time < lastTime ||
        time - lastTime > 0.5
      ) {
        index = next;
        active = createRaceSource(recording[index]);
        setPlayback({ source: active, generation: ++generation });
      }
      lastTime = time;
      active.advance(time - (index === 1 ? INCIDENT_START : 0));
      if (!video.paused) animation = requestAnimationFrame(sync);
    };
    const seek = () => {
      active = undefined;
      sync();
    };
    video.addEventListener('play', sync);
    video.addEventListener('seeked', seek);
    sync();
    return () => {
      cancelAnimationFrame(animation);
      video.removeEventListener('play', sync);
      video.removeEventListener('seeked', seek);
    };
  }, [recording, video]);
  return playback;
}

export function RacePreview({
  children,
  expanded,
  stacked,
  canvasRef,
  clearSelection,
}: {
  children: ReactNode;
  expanded: boolean;
  stacked: boolean;
  canvasRef: Ref<HTMLDivElement>;
  clearSelection: () => void;
}) {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [recording, setRecording] = useState<Recording>();
  const [error, setError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [wanted, setWanted] = useState(
    () => !matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  const [visible, setVisible] = useState(false);
  const progress = useRef<HTMLProgressElement>(null);
  const playback = useRacePlayback(video, recording);
  const showInstruments = stacked && started && !error;

  useEffect(() => {
    const controller = new AbortController();
    loadRecording(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setRecording(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!video) return;
    let onScreen = !window.IntersectionObserver;
    const update = () => setVisible(onScreen && !document.hidden);
    const observer =
      window.IntersectionObserver &&
      new IntersectionObserver(
        ([entry]) => {
          onScreen = entry.isIntersecting && entry.intersectionRatio >= 0.15;
          update();
        },
        { threshold: 0.15 }
      );
    observer?.observe(video);
    document.addEventListener('visibilitychange', update);
    update();
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', update);
      video.pause();
    };
  }, [video]);
  const play = useCallback(() => {
    if (!video?.paused) return;
    void video.play().catch((reason) => {
      if (reason.name !== 'AbortError' && video.paused) setWanted(false);
    });
  }, [video]);
  const startFromTap = () => {
    // Safari can require play() directly in the gesture handler.
    play();
    setWanted(true);
  };
  useEffect(() => {
    if (!video || !recording) return;
    if (visible && wanted && !error) play();
    else video.pause();
  }, [video, recording, visible, wanted, error, play]);
  return (
    <>
      <div
        ref={canvasRef}
        className="relative mx-auto w-full min-h-0 overflow-hidden bg-black"
        onClick={clearSelection}
        style={{
          aspectRatio: showInstruments ? '640 / 648' : '16 / 9',
          maxWidth: expanded
            ? showInstruments
              ? 'calc((100dvh - 100px)*640/648)'
              : 'calc((100dvh - 100px)*16/9)'
            : undefined,
        }}
      >
        <video
          ref={setVideo}
          src="/road-atlanta.mp4"
          className="absolute inset-x-0 top-0 aspect-video w-full"
          muted
          loop
          playsInline
          preload="metadata"
          aria-label="Ferrari 296 GT3 cockpit at Road Atlanta"
          onError={() => setError(true)}
          onPlay={() => setPlaying(true)}
          onPlaying={() => setStarted(true)}
          onPause={() => setPlaying(false)}
          onTimeUpdate={(e) => {
            if (progress.current)
              progress.current.value = e.currentTarget.currentTime;
          }}
        />
        {recording && !error && playing && (
          <button
            className="absolute inset-x-0 top-0 aspect-video w-full focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"
            aria-label="Pause race"
            onClick={() => setWanted(false)}
          />
        )}
        {playback && !error && (
          <LivePreviewProvider
            key={playback.generation}
            recording={playback.source}
          >
            <WidgetErrorBoundary
              widgetName="Preview telemetry"
              fallback={null}
              resetAfterMs={2000}
            >
              <SectorTimingUpdater />
              <ReferenceStoreProvider bridge={window.channelBridge} />
              <LapTraceUpdater browser />
            </WidgetErrorBoundary>
            <RaceOverlay>{children}</RaceOverlay>
          </LivePreviewProvider>
        )}
        {!started && (
          <picture className="pointer-events-none absolute inset-0">
            <source
              media="(max-width: 767px)"
              srcSet="/road-atlanta-mobile.jpg"
            />
            <img
              className="size-full object-cover"
              src="/road-atlanta.jpg"
              alt=""
            />
          </picture>
        )}
        {(error || !recording) && (
          <div
            className="absolute inset-0 grid place-content-center bg-slate-950/70 px-4 text-center text-sm"
            role="status"
          >
            {error
              ? 'Race unavailable. You can still try the widgets below.'
              : 'Loading race…'}
          </div>
        )}
        {recording && !error && !playing && (
          <button
            className="group absolute inset-x-0 top-0 grid aspect-video w-full place-items-center focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"
            aria-label={started ? 'Play race' : 'Start recorded race'}
            onClick={startFromTap}
          >
            <span className="grid size-14 place-items-center rounded-full bg-red-600 text-white shadow-xl shadow-black/50 ring-2 ring-white/90 group-hover:bg-red-500 sm:size-20">
              <Play weight="fill" className="ml-1 size-7 sm:size-10" />
            </span>
          </button>
        )}
      </div>
      <progress
        ref={progress}
        aria-label="Race playback"
        max={RACE_DURATION}
        value={0}
        className="block h-0.5 w-full appearance-none [&::-webkit-progress-bar]:bg-slate-700 [&::-webkit-progress-value]:bg-red-500 [&::-moz-progress-bar]:bg-red-500"
      />
    </>
  );
}
