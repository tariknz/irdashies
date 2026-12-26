import { ManufacturerLogoContext } from '../shared/CarManufacturer/ManufacturerLogoContext';
import { useSessionTimeTiming } from '@irdashies/context';
import { useWidgetVisibility } from '@irdashies/domain/widgetPresentation/useWidgetVisibility';
import { useDriverStandings } from '@irdashies/domain/standings/useDriverStandings';
import { racePhase } from '@irdashies/domain/broadcast/broadcastRows';
import { BroadcastEnter } from '../shared/Broadcast/BroadcastEnter';
import { useBroadcastConfig } from '@irdashies/domain/broadcast/useBroadcastConfig';
import { useBroadcastExcludedCarIdxs } from '@irdashies/domain/broadcast/useBroadcastExcludedCarIdxs';
import { PodiumCard } from './PodiumCard';

/**
 * The podium of each class, up after the checkered flag of a race.
 */
export const BroadcastPodium = () => {
  const settings = useBroadcastConfig('broadcastpodium');
  const { sessionType, state } = useSessionTimeTiming();
  const excludedCarIdxs = useBroadcastExcludedCarIdxs();
  const groups = useDriverStandings(undefined, {
    showAll: true,
    excludedCarIdxs,
  });

  const visible = useWidgetVisibility(
    undefined,
    racePhase(sessionType, state) === 'podium'
  );

  if (!visible) return null;
  if (groups.length === 0) return null;

  const content = (
    <BroadcastEnter
      id="podium"
      className="w-full text-sm"
      style={{
        ['--bg-opacity' as string]: `${settings?.background?.opacity ?? 90}%`,
      }}
    >
      <PodiumCard groups={groups} look={settings?.style} />
    </BroadcastEnter>
  );
  return (
    <ManufacturerLogoContext
      value={settings?.manufacturerLogoStyle ?? 'colour'}
    >
      {content}
    </ManufacturerLogoContext>
  );
};
