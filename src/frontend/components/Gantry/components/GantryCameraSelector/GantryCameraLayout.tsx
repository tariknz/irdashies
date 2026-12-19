import { memo, useMemo, type ReactNode } from 'react';
import {
  cameraStateSelectors,
  useActiveSimulator,
  useCameraStateSelector,
  useSessionCameraGroups,
} from '@irdashies/context';
import { useSwitchCamera } from '@irdashies/domain';
import {
  getWidgetDefaultConfig,
  type CameraGroup,
  type GantryCameraSelectorConfig,
} from '@irdashies/types';
import { useGantrySettings } from '../../hooks/useGantrySettings';
import { useHeld } from '../../hooks/useGantrySessionHold';
import {
  GantryCameraSelector,
  type CameraSelectorGroup,
} from './GantryCameraSelector';

const DEFAULTS: GantryCameraSelectorConfig =
  getWidgetDefaultConfig('gantry').cameraSelector;

const isEmptyGroups = (groups: CameraGroup[] | undefined) =>
  !groups || groups.length === 0;

const toSelectorGroups = (
  groups: CameraGroup[] | undefined
): CameraSelectorGroup[] =>
  (groups ?? []).filter(
    (group) => typeof group?.GroupNum === 'number' && !!group.GroupName?.trim()
  );

interface GantryCameraColumnProps {
  side: GantryCameraSelectorConfig['side'];
}

/** Hidden when the session lists no cameras, e.g. LMU, which cannot switch. */
const GantryCameraColumn = memo(({ side }: GantryCameraColumnProps) => {
  const activeSimulator = useActiveSimulator();
  const sessionGroups = useHeld(useSessionCameraGroups(), isEmptyGroups);
  const activeGroupNum = useCameraStateSelector(cameraStateSelectors.groupNum);
  const switchCamera = useSwitchCamera();
  const groups = useMemo(
    () => toSelectorGroups(sessionGroups),
    [sessionGroups]
  );

  if (activeSimulator !== null && activeSimulator !== 'iracing') return null;
  if (groups.length === 0) return null;

  return (
    <GantryCameraSelector
      groups={groups}
      activeGroupNum={activeGroupNum}
      side={side}
      onSelect={switchCamera}
    />
  );
});
GantryCameraColumn.displayName = 'GantryCameraColumn';

export interface GantryCameraLayoutProps {
  /** The active Gantry view. */
  children: ReactNode;
}

/** Puts the camera buttons beside whichever view is showing. */
export const GantryCameraLayout = ({ children }: GantryCameraLayoutProps) => {
  const config = useGantrySettings()?.cameraSelector;
  const enabled = config?.enabled ?? DEFAULTS.enabled;
  const side =
    config?.side === 'left' || config?.side === 'right'
      ? config.side
      : DEFAULTS.side;
  const column = enabled ? <GantryCameraColumn side={side} /> : null;

  return (
    <div className="flex min-h-0 flex-1">
      {side === 'left' && column}
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      {side === 'right' && column}
    </div>
  );
};
