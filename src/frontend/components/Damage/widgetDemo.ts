import { useDemoFrame } from '@irdashies/frontend/widgetDemo/demoFrame';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import { useDamage } from './hooks/useDamage';
import { useDamageCar, type DamageCarInfo } from './hooks/useDamageCar';
import type { DamageSnapshot } from './logic';

const DEMO_WARNING_CYCLE = [0x01, 0x04, 0x40, 0x02, 0x08, 0] as const;

export const getDemoDamage = (elapsedSec = 0): DamageSnapshot => {
  const repairCycle = 20;
  const optCycle = 8;
  const repairTime = Math.max(
    0,
    repairCycle - (elapsedSec % (repairCycle + 2))
  );
  const optRepairTime = Math.max(0, optCycle - (elapsedSec % (optCycle + 2)));

  const wave = (offset: number, period: number) =>
    0.5 + 0.5 * Math.sin((elapsedSec + offset) * ((Math.PI * 2) / period));

  const dentOf = (offset: number) => {
    const v = wave(offset, 14);
    if (v > 0.85) return 2;
    if (v > 0.55) return 1;
    return 0;
  };

  const suspOf = (offset: number) => {
    const v = wave(offset, 10);
    if (v < 0.2) return 0.01;
    if (v < 0.55) return 0.12;
    if (v < 0.8) return 0.35;
    return 0.55;
  };

  const tyreOf = (offset: number, punctureAt: number) => {
    const phase = (elapsedSec + offset) % 24;
    if (phase > punctureAt && phase < punctureAt + 4) return 0.005;
    return 0.55 + 0.4 * wave(offset, 18);
  };

  return {
    dentSeverity: [
      dentOf(0),
      dentOf(2),
      dentOf(4),
      dentOf(1.5),
      dentOf(3.5),
      dentOf(5),
      dentOf(6.5),
      dentOf(8),
    ],
    wheelDetached: [false, false, wave(9, 30) > 0.92, false],
    suspensionDamage: [suspOf(0), suspOf(2.5), suspOf(5), suspOf(7.5)],
    tyreWear: [tyreOf(0, 16), tyreOf(3, 20), tyreOf(6, 12), tyreOf(9, 18)],
    tyrePressure: [172, 171, 169, 170],
    aeroDamage: 0.05 + 0.35 * wave(1, 16),
    repairTime,
    optRepairTime,
    repairNeeded: repairTime > 0,
    optRepairNeeded: optRepairTime > 0,
    bodyDetached: false,
    engineWarnings:
      DEMO_WARNING_CYCLE[
        Math.floor(elapsedSec / 3) % DEMO_WARNING_CYCLE.length
      ],
  };
};

const DEMO_CAR: DamageCarInfo = { bodyStyle: 'gtMid' };

const useDemoDamage = (): DamageSnapshot =>
  useDemoFrame(true, getDemoDamage) ?? getDemoDamage();

const useDemoDamageCar = (): DamageCarInfo => DEMO_CAR;

export default defineWidgetDemo('damage', [
  demoValue(useDamage, useDemoDamage),
  demoValue(useDamageCar, useDemoDamageCar),
]);
