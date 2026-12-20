import {
  useDriverControlsSnapshot,
  useDrivingState,
  useSessionVisibility,
} from '@irdashies/context';
import { latAccelToG, msToG } from '@irdashies/domain/grip/gripMath';
import type { GripConfig } from '@irdashies/types';
import { GripPlot } from './GripPlot/GripPlot';

export const Grip = ({
  background,
  maxG,
  smoothing,
  trailSamples,
  showEnvelope,
  showTrail,
  showCurrent,
  showOnlyWhenOnTrack,
  sessionVisibility,
}: GripConfig) => {
  const snapshot = useDriverControlsSnapshot();
  const { isDriving } = useDrivingState();
  const isVisibleInSession = useSessionVisibility(sessionVisibility);

  if (!isVisibleInSession) return null;
  if (showOnlyWhenOnTrack && !isDriving) return null;

  const latG = latAccelToG(snapshot?.latAccel ?? 0);
  const longG = msToG(snapshot?.longAccel ?? 0);

  return (
    <div
      className="h-full w-full rounded-sm bg-slate-800/(--bg-opacity) p-1"
      style={{ ['--bg-opacity' as string]: `${background.opacity}%` }}
    >
      <GripPlot
        latG={latG}
        longG={longG}
        sampleVersion={snapshot?.version ?? 0}
        maxG={maxG}
        smoothingMs={smoothing}
        trailSamples={trailSamples}
        showEnvelope={showEnvelope}
        showTrail={showTrail}
        showCurrent={showCurrent}
      />
    </div>
  );
};
