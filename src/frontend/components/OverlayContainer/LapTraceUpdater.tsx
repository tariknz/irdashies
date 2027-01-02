import { useMemo } from 'react';
import type { LapTraceConfig, LapTraceSource } from '@irdashies/types';
import {
  useActiveSimulator,
  useDashboard,
  useLapTraceRecorder,
  useWidgetsForThisDisplay,
} from '@irdashies/context';
import { effectiveReferenceSource } from '@irdashies/domain/lapTrace/effectiveReferenceSource';
import { useOptimalLapAvailable } from '@irdashies/domain/lapTrace/useOptimalLapAvailable';

/**
 * Runs the lap-trace recorder for this window. Renders nothing.
 *
 * Mounted outside the hide wrapper, unlike the widgets themselves. Alt+H
 * unmounts everything it wraps, and unmounting the recorder resets its store,
 * which throws away the lap being driven and leaves the reference blank until
 * iRacing next republishes its session — in a solo stint, possibly never.
 * Hiding the overlay should hide the overlay, not stop recording.
 *
 * Still scoped to the display that hosts the widget: the recorder persists
 * laps, so one per window would have every window writing the same lap.
 *
 * `browser` is the OBS/browser-source renderer, which has no display bounds to
 * scope by and no lap-trace bridge behind it. The recorder runs there all the
 * same: it is what allocates the active lap and feeds it, so without it that
 * view draws no trace at all, however many laps are driven. Nothing is read
 * from or written to disk in that mode — a reference appears once a clean lap
 * has been driven in the browser view itself, and the imported sources stay
 * out of reach (see setReferenceFromSource).
 *
 * The source is the one that can be supplied: a session best chosen for LMU
 * falls back to the personal best under iRacing, and so does the optimal lap
 * on a track without corner data until its corners have been detected.
 */
const RECORDER_OFF: LapTraceSource | null = null;

export const LapTraceUpdater = ({ browser = false }: { browser?: boolean }) => {
  const widgets = useWidgetsForThisDisplay(browser);
  const simulator = useActiveSimulator();
  const optimalLapAvailable = useOptimalLapAvailable();
  const { currentDashboard } = useDashboard();
  const ownerId = useMemo(() => {
    const laptraces = (currentDashboard?.widgets ?? []).filter(
      (w) => w.enabled && (w.type ?? w.id) === 'laptrace'
    );
    return (laptraces.find((w) => w.id === 'laptrace') ?? laptraces[0])?.id;
  }, [currentDashboard]);

  const { referenceSource, persist, minBrakePeak } = useMemo(() => {
    const laptraces = widgets.filter((w) => (w.type ?? w.id) === 'laptrace');
    const widget =
      laptraces.find((w) => w.id === ownerId) ??
      laptraces.find((w) => w.id === 'laptrace') ??
      laptraces[0];
    if (!widget) return { referenceSource: RECORDER_OFF, persist: false };
    const config = widget.config as LapTraceConfig | undefined;
    return {
      referenceSource: effectiveReferenceSource(
        config?.referenceSource ?? 'best',
        simulator,
        optimalLapAvailable
      ),
      persist: ownerId === undefined || widget.id === ownerId,
      minBrakePeak: config?.brakeCueMinPeak,
    };
  }, [widgets, ownerId, simulator, optimalLapAvailable]);

  return referenceSource ? (
    <Recorder
      referenceSource={referenceSource}
      persist={persist}
      minBrakePeak={minBrakePeak}
    />
  ) : null;
};

/**
 * The hook itself, behind a component so it is only called when the widget is
 * enabled — a hook cannot be called conditionally, and a disabled Lap Trace
 * should cost nothing at all.
 */
const Recorder = ({
  referenceSource,
  persist,
  minBrakePeak,
}: {
  referenceSource: LapTraceSource;
  persist: boolean;
  minBrakePeak?: number;
}) => {
  useLapTraceRecorder(referenceSource, persist, minBrakePeak);
  return null;
};
