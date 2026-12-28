import { bindInputHistory } from '../shims/recordedInput';
import { RacePoster } from '../components/RacePoster';
import {
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useState,
} from 'react';
import {
  useTrackStateSelector,
  ReferenceStoreProvider,
} from '@irdashies/context';
import { Pause, Play } from '@phosphor-icons/react';
import { SectorTimingUpdater } from '@irdashies/frontend/context/SectorTimingStore/SectorTimingUpdater';
import { LapTraceUpdater } from '@irdashies/frontend/components/OverlayContainer/LapTraceUpdater';
import { WidgetErrorBoundary } from '../components/WidgetErrorBoundary';
import { LivePreviewProvider } from '../utils/mockSetup';
import {
  createRaceSource,
  clipAtTime,
  loadRecording,
  RACE_SCENES,
  type RaceScene,
  type Recording,
} from '../utils/raceRecording';

// Keep placeholder values out of view until the first sample after a cut.
function RaceOverlay({
  children,
  source,
}: {
  children: ReactNode;
  source: ReturnType<typeof createRaceSource>;
}) {
  const ready = useTrackStateSelector((state) => state.sessionTime > 0);
  return (
    <div
      data-recorded-race
      ref={(element) => {
        if (element) bindInputHistory(element, source.getInputHistory);
      }}
      className="pointer-events-none absolute inset-0"
      style={{ visibility: ready ? 'visible' : 'hidden' }}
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
      {children}
    </div>
  );
}

function useRacePlayback(
  video: HTMLVideoElement | null,
  selectedIndex: number,
  recording?: Recording
) {
  const [playback, setPlayback] = useState<{
    source: ReturnType<typeof createRaceSource>;
    scene: RaceScene;
    generation: number;
  }>();
  useEffect(() => {
    if (!video || !recording) return;
    const selected = recording[selectedIndex];
    let active: ReturnType<typeof createRaceSource> | undefined;
    let clip: Recording[number] | undefined;
    let lastTime = -1;
    let animation = 0;
    const sync = () => {
      cancelAnimationFrame(animation);
      if (video.seeking) return;
      const time = video.currentTime;
      if (selected && (time < selected.start || time >= selected.end)) {
        video.currentTime = selected.start;
        return;
      }
      const next = clipAtTime(recording, time);
      if (
        !active ||
        next !== clip ||
        time < lastTime ||
        time - lastTime > 0.5
      ) {
        clip = next;
        const source = createRaceSource(clip);
        active = source;
        setPlayback((previous) => ({
          source,
          scene: next.scene,
          generation: (previous?.generation ?? 0) + 1,
        }));
      }
      lastTime = time;
      active.advance(time - next.start);
      if (!video.paused) animation = requestAnimationFrame(sync);
    };
    const seek = () => {
      active = undefined;
      sync();
    };
    video.addEventListener('play', sync);
    video.addEventListener('seeked', seek);
    if (selected) video.currentTime = selected.start;
    else if (!video.paused || video.played.length) sync();
    return () => {
      cancelAnimationFrame(animation);
      video.removeEventListener('play', sync);
      video.removeEventListener('seeked', seek);
    };
  }, [selectedIndex, recording, video]);
  return playback;
}

export function RacePreview({
  toolbar,
  children,
  expanded,
  stacked,
  canvasRef,
  clearSelection,
  onSceneChange,
}: {
  toolbar: ReactNode;
  children: ReactNode;
  expanded: boolean;
  stacked: boolean;
  canvasRef: Ref<HTMLDivElement>;
  clearSelection: () => void;
  onSceneChange: (scene: RaceScene) => void;
}) {
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const [recording, setRecording] = useState<Recording>();
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [error, setError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [wanted, setWanted] = useState(
    () => !matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  const [visible, setVisible] = useState(false);
  const playback = useRacePlayback(video, selectedIndex, recording);
  const scene = playback?.scene;
  useEffect(() => {
    if (scene) onSceneChange(scene);
  }, [scene, onSceneChange]);
  const showInstruments = stacked && (wanted || started) && !error;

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
    if (visible) play();
    setWanted(true);
  };
  useEffect(() => {
    if (!video || !recording) return;
    if (visible && wanted && !error) play();
    else video.pause();
  }, [video, recording, visible, wanted, error, play]);
  const action = playing ? 'Pause race' : 'Play race';
  return (
    <>
      <div className="relative z-30 flex shrink-0 flex-wrap items-center gap-1.5 px-2 py-1 bg-slate-900 rounded-t-sm border-b border-slate-700/50">
        <button
          type="button"
          aria-label={action}
          title={action}
          disabled={!recording || error}
          className="cursor-pointer rounded-sm p-1.5 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-50"
          onClick={playing ? () => setWanted(false) : startFromTap}
        >
          {playing ? (
            <Pause size={18} weight="fill" />
          ) : (
            <Play size={18} weight="fill" />
          )}
        </button>
        <select
          aria-label="Race clip"
          value={selectedIndex}
          disabled={!recording || error}
          onChange={(event) => {
            const index = Number(event.target.value);
            if (video && index === -1) video.currentTime = 0;
            setSelectedIndex(index);
          }}
          className="max-w-full rounded-sm border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-white"
        >
          <option value={-1}>All clips</option>
          {RACE_SCENES.map(({ label }, index) => (
            <option key={label} value={index}>
              {label}
            </option>
          ))}
        </select>
        {toolbar}
      </div>
      <div
        className={
          expanded ? 'min-h-0 flex-1 [container-type:size]' : undefined
        }
      >
        <div
          ref={canvasRef}
          className="relative mx-auto w-full min-h-0 overflow-hidden bg-black"
          onClick={clearSelection}
          style={{
            aspectRatio: showInstruments ? '640 / 648' : '16 / 9',
            maxWidth: expanded
              ? showInstruments
                ? 'calc(100cqh*640/648)'
                : 'calc(100cqh*16/9)'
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
          />
          {playback && !error && (
            <LivePreviewProvider
              key={playback.generation}
              recording={playback.source}
            >
              <RaceOverlay source={playback.source}>{children}</RaceOverlay>
            </LivePreviewProvider>
          )}
          {!started && <RacePoster />}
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
          {recording && !error && !started && !playing && !wanted && (
            <button
              className="group absolute inset-x-0 top-0 grid aspect-video w-full place-items-center focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"
              aria-label="Start recorded race"
              onClick={startFromTap}
            >
              <span className="grid size-14 place-items-center rounded-full bg-red-600 text-white shadow-xl shadow-black/50 ring-2 ring-white/90 group-hover:bg-red-500 sm:size-20">
                <Play weight="fill" className="ml-1 size-7 sm:size-10" />
              </span>
            </button>
          )}
        </div>
      </div>
    </>
  );
}
