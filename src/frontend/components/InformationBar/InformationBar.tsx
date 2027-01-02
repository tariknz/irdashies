import { ManufacturerLogoContext } from '../shared/CarManufacturer/ManufacturerLogoContext';
import {
  useGeneralSettings,
  useDrivingState,
  useSessionVisibility,
} from '@irdashies/context';
import { SessionBar } from '../Standings/components/SessionBar/SessionBar';
import { useInformationBarSettings } from '@irdashies/domain';

export const InformationBar = () => {
  const settings = useInformationBarSettings();
  const generalSettings = useGeneralSettings();
  const { isDriving } = useDrivingState();
  const isSessionVisible = useSessionVisibility(settings?.sessionVisibility);

  if (!settings?.enabled) {
    return null;
  }

  if (!isSessionVisible) {
    return null;
  }

  if (settings?.showOnlyWhenOnTrack && !isDriving) {
    return null;
  }

  const isCompact =
    generalSettings?.compactMode === 'compact' ||
    generalSettings?.compactMode === 'ultra';

  const content = (
    <div
      className={`w-full bg-slate-800/(--bg-opacity) rounded-sm ${!isCompact ? 'p-2' : ''} overflow-hidden pointer-events-none`}
      style={{
        ['--bg-opacity' as string]: `${settings?.background?.opacity ?? 60}%`,
      }}
    >
      <SessionBar
        settings={settings}
        opacity={settings?.foreground?.opacity}
        standalone
      />
    </div>
  );
  return (
    <ManufacturerLogoContext
      value={settings?.manufacturerLogoStyle ?? 'colour'}
    >
      {content}
    </ManufacturerLogoContext>
  );
};

InformationBar.displayName = 'InformationBar';
