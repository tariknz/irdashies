import {
  useDriverControlsSnapshot,
  useDrivingState,
  useSessionVisibility,
} from '@irdashies/context';
import { msToG } from '@irdashies/domain/grip/gripMath';
import type { GripConfig } from '@irdashies/types';
import { GripPlot } from './GripPlot/GripPlot';

type GripProps = Partial<GripConfig>;

export const Grip = ({
  background,
  maxG = 2,
  trailSamples = 300,
  showEnvelope = true,
  showTrail = true,
  showCurrent = true,
  showOnlyWhenOnTrack,
  sessionVisibility,
}: GripProps) => {
  const snapshot = useDriverControlsSnapshot();
  const { isDriving } = useDrivingState();
  const isVisibleInSession = useSessionVisibility(sessionVisibility);

  if (!isVisibleInSession) return null;
  if (showOnlyWhenOnTrack && !isDriving) return null;

  // iRacing reports lateral acceleration positive to the left; the plot reads
  // like the driver does, with a right-hand corner pushing the dot right.
  const latG = snapshot?.latAccel !== undefined ? -msToG(snapshot.latAccel) : 0;
  const longG = snapshot?.longAccel !== undefined ? msToG(snapshot.longAccel) : 0;

  return (
    <div
      className="h-full w-full rounded-sm bg-slate-800/(--bg-opacity) p-1"
      style={{
        ['--bg-opacity' as string]: `${background?.opacity ?? 80}%`,
      }}
    >
      <GripPlot
        latG={latG}
        longG={longG}
        sampleVersion={snapshot?.version ?? 0}
        maxG={maxG}
        trailSamples={trailSamples}
        showEnvelope={showEnvelope}
        showTrail={showTrail}
        showCurrent={showCurrent}
      />
    </div>
  );
};
Grip.displayName = 'Grip';
