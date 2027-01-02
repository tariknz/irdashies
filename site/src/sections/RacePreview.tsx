import { bindInputHistory } from '../shims/recordedInput';
import { RacePoster } from '../components/RacePoster';
import { useSiteT } from '../i18n/siteLanguage';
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
import { Pause, Play } from '@phosphor-icons/react';
import { SectorTimingUpdater } from '@irdashies/frontend/context/SectorTimingStore/SectorTimingUpdater';
import { LapTraceUpdater } from '@irdashies/frontend/components/OverlayContainer/LapTraceUpdater';
import { WidgetErrorBoundary } from '../components/WidgetErrorBoundary';
import { LivePreviewProvider } from '../utils/mockSetup';
import {
  createRaceSource,
  sceneIndexAt,
  createRecordingCache,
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
  index: number,
  changeScene: (index: number) => void,
  cache: React.RefObject<ReturnType<typeof createRecordingCache> | null>,
  recording?: Recording
) {
  const [playback, setPlayback] = useState<{
    source: ReturnType<typeof createRaceSource>;
    scene: RaceScene;
    generation: number;
  }>();
  useEffect(() => {
    if (!video || !recording) return;
    let prefetched = false;
    let active: ReturnType<typeof createRaceSource> | undefined;

    let lastTime = -1;
    let animation = 0;
    const sync = () => {
      cancelAnimationFrame(animation);
      if (video.seeking) return;
      const time = video.currentTime;
      if (time < recording.start || time >= recording.end) {
        if (selectedIndex >= 0) video.currentTime = recording.start;
        else {
          const next = sceneIndexAt(time);
          if (next !== index) {
            changeScene(next);
          }
        }
        return;
      }
      if (
        !prefetched &&
        selectedIndex < 0 &&
        !video.paused &&
        recording.end - time < 6
      ) {
        prefetched = true;
        cache.current?.prefetch(index);
      }
      if (!active || time < lastTime || time - lastTime > 0.5) {
        const source = createRaceSource(recording);
        active = source;
        setPlayback((previous) => ({
          source,
          scene: recording.scene,
          generation: (previous?.generation ?? 0) + 1,
        }));
      }
      lastTime = time;
      active.advance(time - recording.start);
      if (!video.paused) animation = requestAnimationFrame(sync);
    };
    const seek = () => {
      active = undefined;
      sync();
    };
    video.addEventListener('play', sync);
    video.addEventListener('seeked', seek);
    if (!video.paused || video.played.length || selectedIndex >= 0) sync();
    return () => {
      cancelAnimationFrame(animation);
      video.removeEventListener('play', sync);
      video.removeEventListener('seeked', seek);
    };
  }, [selectedIndex, index, changeScene, cache, recording, video]);
  return playback?.scene === recording?.scene ? playback : undefined;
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
  const t = useSiteT();
  const [video, setVideo] = useState<HTMLVideoElement | null>(null);
  const cache = useRef<ReturnType<typeof createRecordingCache> | null>(null);
  const [index, setIndex] = useState(0);
  const [loaded, setRecording] = useState<Recording>();
  const recording = loaded?.scene === RACE_SCENES[index] ? loaded : undefined;
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [error, setError] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [wanted, setWanted] = useState(
    () => !matchMedia('(prefers-reduced-motion: reduce)').matches
  );
  const [visible, setVisible] = useState(false);
  const changeScene = useCallback(
    (next: number) => {
      const ready = cache.current?.peek(next);
      // Cross preloaded cuts without interrupting video or flashing a loader.
      if (!ready) video?.pause();
      setRecording(ready);
      setIndex(next);
      setError(false);
    },
    [video]
  );
  const playback = useRacePlayback(
    video,
    selectedIndex,
    index,
    changeScene,
    cache,
    recording
  );
  const scene = playback?.scene;
  useEffect(() => {
    if (scene) onSceneChange(scene);
  }, [scene, onSceneChange]);
  const showInstruments = stacked && (wanted || started) && !error;

  useEffect(() => {
    const recordings = createRecordingCache();
    cache.current = recordings;
    return () => recordings.dispose();
  }, []);
  useEffect(() => {
    let current = true;
    cache.current
      ?.select(index)
      .then((data) => {
        if (current) setRecording(data);
      })
      .catch(() => {
        if (current) setError(true);
      });
    return () => {
      current = false;
    };
  }, [index]);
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
  const action = t(playing ? 'race.pause' : 'race.play');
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
          aria-label={t('race.clip.ariaLabel')}
          value={selectedIndex}
          disabled={!video}
          onChange={(event) => {
            const choice = Number(event.target.value);
            const target = Math.max(0, choice);
            if (video) {
              if (target !== index) changeScene(target);
              video.currentTime = RACE_SCENES[target].start;
            }
            setSelectedIndex(choice);
          }}
          className="max-w-full rounded-sm border border-slate-600 bg-slate-800 px-2 py-1 text-sm text-white"
        >
          <option value={-1}>{t('race.clip.all')}</option>
          {RACE_SCENES.map(({ id }, index) => (
            <option key={id} value={index}>
              {t(`race.clip.${id}`)}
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
            aria-label={t('race.video.ariaLabel')}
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
              {t(error ? 'race.unavailable' : 'race.loading')}
            </div>
          )}
          {recording && !error && !started && !playing && !wanted && (
            <button
              className="group absolute inset-x-0 top-0 grid aspect-video w-full place-items-center focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white"
              aria-label={t('race.start.ariaLabel')}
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
