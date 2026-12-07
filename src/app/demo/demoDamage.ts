import { DEMO_CONTACT_AT } from './demoTraffic';
import type { DemoBeat, DemoTelemetryPatch } from './timeline';

export const DEMO_DAMAGE_REPAIR_START = 150;
export const DEMO_DAMAGE_REPAIRED_AT = 172;

const REPAIR_S = 12.5;
const OPTIONAL_REPAIR_S = 4;
const WATER_TEMP_WARNING = 0x01;

const DENTS = [1, 0, 2, 0, 0, 0, 1, 0];
const SUSPENSION = [0.18, 0.01, 0.06, 0];
const WHEELS = [false, false, false, false];
const AERO = 0.18;

const damage = (repairLeft: number): DemoTelemetryPatch => ({
  LmuDentSeverity: DENTS,
  LmuSuspensionDamage: SUSPENSION,
  LmuWheelDetached: WHEELS,
  LmuAeroDamage: [AERO],
  PitRepairLeft: [REPAIR_S * repairLeft],
  PitOptRepairLeft: [OPTIONAL_REPAIR_S * repairLeft],
  PitRepairNeeded: [true],
  PitOptRepairNeeded: [true],
  EngineWarnings: [WATER_TEMP_WARNING],
});

const UNREPAIRED = damage(1);

export const contactDamageBeat: DemoBeat = {
  id: 'contact-damage',
  start: DEMO_CONTACT_AT,
  duration: DEMO_DAMAGE_REPAIRED_AT - DEMO_CONTACT_AT,
  telemetry: (_frame, { loopTime }) =>
    loopTime < DEMO_DAMAGE_REPAIR_START
      ? UNREPAIRED
      : damage(
          1 -
            (loopTime - DEMO_DAMAGE_REPAIR_START) /
              (DEMO_DAMAGE_REPAIRED_AT - DEMO_DAMAGE_REPAIR_START)
        ),
};
