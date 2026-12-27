import {
  useActiveSimulator,
  trackStateSelectors,
  useTrackStateSelector,
} from '@irdashies/context';
import { useWidgetVisibility } from '@irdashies/domain/widgetPresentation/useWidgetVisibility';
import { DamageDisplay, LMU_WARNING_ICONS } from './components/DamageDisplay';
import { useDamage } from './hooks/useDamage';
import { useDamageCar } from './hooks/useDamageCar';
import { useDamageSettings } from './hooks/useDamageSettings';
import { hasCarDamage } from './logic';

export const Damage = () => {
  const simulator = useActiveSimulator();
  const settings = useDamageSettings();
  const data = useDamage();
  const car = useDamageCar();
  const isOnTrack = useTrackStateSelector(trackStateSelectors.isOnTrack);
  const visible = useWidgetVisibility(
    settings.sessionVisibility,
    !settings.showOnlyWhenOnTrack || !!isOnTrack,
    !settings.showOnlyWhenDamaged || hasCarDamage(data)
  );

  if (!visible) return null;

  return (
    <DamageDisplay
      data={data}
      opacity={settings.background.opacity}
      showIntegrity={settings.showIntegrity}
      showStats={settings.showStats}
      showTyreWear={settings.showTyreWear}
      showCornerBadges={settings.showCornerBadges}
      showCornerPct={settings.showCornerPct}
      bodyStyle={car.bodyStyle}
      warningIcons={simulator === 'lmu' ? LMU_WARNING_ICONS : undefined}
    />
  );
};
