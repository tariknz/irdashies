/**
 * The driver-adjustable systems the overlay knows how to display.
 *
 * Shared rather than owned by the processor because the widget renders a fixed
 * set of rows and blanks the ones the current car does not have — so it needs
 * the labels for adjustments that are absent from the snapshot.
 *
 * Only settings belong here: things a driver turns a dial to change and then
 * wants to read back. Momentary controls are deliberately excluded — dcStarter,
 * dcHeadlightFlash, dcTearOffVisor, the wiper controls, dcDashPage and
 * dcPitSpeedLimiterToggle are button presses rather than state. So is
 * dcTractionControlToggle, despite the name: recorded sessions show it reading
 * false continuously while traction control is set to 1..5, so treating it as
 * an on/off state would misreport every car that has it.
 */
export interface CarSystemDefinition {
  /** Telemetry variable name, e.g. 'dcABS'. Stable identity for the column. */
  key: string;
  /** Key of the full label, used in settings, in `widgets/carsystems.json`. */
  labelKey: string;
  /** Key of the abbreviation for the column header, where space is tight. */
  shortKey: string;
  /** Decimal places the value is meaningful to. */
  precision: number;
  /** Appended on display. */
  unit?: string;
  /**
   * Set where the scale is known to run negative, so 0 is an ordinary setting
   * rather than "off".
   *
   * The processor also works this out at runtime by watching for a negative
   * value, which is enough for a variable that spends most of its time away
   * from zero. It is not enough for one centred on zero: the neutral setting
   * would be reported as off until the driver happened to cross into negative,
   * and a session that never leaves the middle of the range would never
   * correct itself.
   */
  signed?: boolean;
  /**
   * Tailwind background class for the column header chip, in the Pitlane
   * Helper's idiom: a solid colour behind small bold caps.
   *
   * Colours carry meaning where the app already has one. Amber is fuel because
   * FuelCalculator is amber throughout. Yellow is deliberately unused: it means
   * caution and off-track elsewhere (Flag, Battle), and a fuel column that
   * looked like a warning would be actively misleading. Red is braking, which
   * is why brake bias takes it.
   */
  chip: string;
  /** A brighter shade of the same colour for thin borders on dark overlays. */
  outline: string;
}

export const CAR_SYSTEM_ADJUSTMENTS: readonly CarSystemDefinition[] = [
  {
    key: 'dcBrakeBias',
    labelKey: 'system.brakeBias',
    shortKey: 'system.brakeBias.short',
    precision: 1,
    unit: '%',
    chip: 'bg-red-600',
    outline: 'inset-ring-red-400',
  },
  // The W13's fine bias trim, beside the coarse dcBrakeBias: -1..1 in 21 steps,
  // so 0.1 a click and one decimal.
  {
    key: 'dcBrakeBiasFine',
    labelKey: 'system.brakeBiasFine',
    shortKey: 'system.brakeBiasFine.short',
    precision: 1,
    // Centred on zero, so declared rather than observed - see the weight
    // jacker. A car sat on a neutral trim would otherwise read as switched off.
    signed: true,
    chip: 'bg-red-700',
    outline: 'inset-ring-red-500',
  },
  // The brake bias target, on the cars whose migration works towards one. Both
  // GTP photographs name it that; it runs -5..5 in 11 steps beside the
  // migration dial, and the two were swept independently without ever moving
  // on the same frame.
  {
    key: 'dcBrakeMisc',
    labelKey: 'system.brakeBiasTarget',
    shortKey: 'system.brakeBiasTarget.short',
    precision: 0,
    // Centred on zero, and the W13 publishes it sitting at 0 for a whole
    // session, which is exactly the case observation cannot rescue.
    signed: true,
    chip: 'bg-red-800',
    outline: 'inset-ring-red-600',
  },
  // A rear brake valve, not a brake bias, despite the name - and never a
  // substitute for dcBrakeBias. The Renault Clio runs it 10..40 while
  // dcBrakeBias sits untouched at 59.2%, matched frame-for-frame against a
  // photograph of the car's own screen, which offers a rear brake valve and no
  // bias adjustment at all. The TCR settles the coexistence question outright:
  // its screen lists "Brake pressure bias" and "Rear brake valve" as two
  // separate rows (reported by L061N on #723, with a screenshot).
  //
  // The W13 is the exception and is renamed there; it uses this channel for
  // brake migration. The Caterham Academy was checked and does not publish the
  // channel at all - four captures carry nothing but dcDashPage - so any car
  // said to have a valve is worth confirming rather than assuming.
  {
    key: 'dcPeakBrakeBias',
    labelKey: 'system.rearBrakeValve',
    shortKey: 'system.rearBrakeValve.short',
    precision: 0,
    chip: 'bg-rose-700',
    outline: 'inset-ring-rose-500',
  },
  {
    key: 'dcABS',
    labelKey: 'system.abs',
    shortKey: 'system.abs.short',
    precision: 0,
    chip: 'bg-green-600',
    outline: 'inset-ring-green-400',
  },
  {
    key: 'dcTractionControl',
    labelKey: 'system.tractionControl',
    shortKey: 'system.tractionControl.short',
    precision: 0,
    chip: 'bg-blue-700',
    outline: 'inset-ring-blue-500',
  },
  {
    key: 'dcTractionControl2',
    labelKey: 'system.tractionControl2',
    shortKey: 'system.tractionControl2.short',
    precision: 0,
    chip: 'bg-sky-600',
    outline: 'inset-ring-sky-400',
  },
  {
    key: 'LmuTCCut',
    labelKey: 'system.tcCutLmu',
    shortKey: 'system.tcCut.short',
    precision: 0,
    chip: 'bg-sky-700',
    outline: 'inset-ring-sky-500',
  },
  {
    key: 'LmuTCSlip',
    labelKey: 'system.tcSlipLmu',
    shortKey: 'system.tcSlip.short',
    precision: 0,
    chip: 'bg-sky-800',
    outline: 'inset-ring-sky-600',
  },
  {
    key: 'dcThrottleShape',
    labelKey: 'system.throttleShape',
    shortKey: 'system.throttleShape.short',
    precision: 0,
    chip: 'bg-purple-600',
    outline: 'inset-ring-purple-400',
  },
  {
    key: 'dcEnginePower',
    labelKey: 'system.enginePower',
    shortKey: 'system.enginePower.short',
    precision: 0,
    chip: 'bg-violet-700',
    outline: 'inset-ring-violet-500',
  },
  // The W13's engine braking dial, 1..12.
  {
    key: 'dcEngineBraking',
    labelKey: 'system.engineBraking',
    shortKey: 'system.engineBraking.short',
    precision: 0,
    chip: 'bg-violet-800',
    outline: 'inset-ring-violet-600',
  },
  // The P217's power steering assist, 1..5. The only car seen publishing it,
  // and its own adjustment screen calls it an assist, so the catalogue takes
  // that name rather than needing an override for a single case.
  {
    key: 'dcPowerSteering',
    labelKey: 'system.powerSteeringAssist',
    shortKey: 'system.powerSteeringAssist.short',
    precision: 0,
    chip: 'bg-zinc-700',
    outline: 'inset-ring-zinc-500',
  },
  {
    key: 'dcFuelMixture',
    labelKey: 'system.fuelMixture',
    shortKey: 'system.fuelMixture.short',
    precision: 0,
    chip: 'bg-amber-600',
    outline: 'inset-ring-amber-400',
  },
  {
    key: 'dcAntiRollFront',
    labelKey: 'system.arbFront',
    shortKey: 'system.arbFront.short',
    precision: 0,
    chip: 'bg-teal-600',
    outline: 'inset-ring-teal-400',
  },
  {
    key: 'dcAntiRollRear',
    labelKey: 'system.arbRear',
    shortKey: 'system.arbRear.short',
    precision: 0,
    chip: 'bg-teal-700',
    outline: 'inset-ring-teal-500',
  },
  {
    key: 'dcDiffEntry',
    labelKey: 'system.diffEntry',
    shortKey: 'system.diffEntry.short',
    precision: 0,
    chip: 'bg-indigo-600',
    outline: 'inset-ring-indigo-400',
  },
  {
    key: 'dcDiffMiddle',
    labelKey: 'system.diffMid',
    shortKey: 'system.diffMid.short',
    precision: 0,
    chip: 'bg-indigo-700',
    outline: 'inset-ring-indigo-500',
  },
  // The high-speed differential, not an exit setting. The W13 lists its three
  // as Entry / MID / HISPD, and dcDiffExit is the one that tracks HISPD.
  {
    key: 'dcDiffExit',
    labelKey: 'system.diffHighSpeed',
    shortKey: 'system.diffHighSpeed.short',
    precision: 0,
    chip: 'bg-indigo-800',
    outline: 'inset-ring-indigo-600',
  },
  // Hybrid deployment, on the cars that have it. Only the two dials appear
  // here: the driver sets a deploy level and a regen level and reads them back,
  // which is exactly what this widget is for. The energy those dials govern —
  // EnergyERSBatteryPct and friends — is a live readout that swings the full
  // 0..100% inside a single lap, and belongs in a gauge rather than in a table
  // of dial positions.
  //
  // Levels are fractional 0..1, matching the Hybrid: DeployLevel / RegenLevel
  // pair in session info, so they are shown to one decimal as the setup screen
  // does. Sweeping both in the IR18 confirms the step: deploy moves 0.1..1 in
  // ten steps, regen 0.5..1 in six, so one decimal is exactly right.
  {
    key: 'dcMGUKDeployFixed',
    labelKey: 'system.deployLevel',
    shortKey: 'system.deployLevel.short',
    precision: 1,
    chip: 'bg-orange-600',
    outline: 'inset-ring-orange-400',
  },
  {
    key: 'dcMGUKRegenGain',
    labelKey: 'system.regenLevel',
    shortKey: 'system.regenLevel.short',
    precision: 1,
    chip: 'bg-emerald-600',
    outline: 'inset-ring-emerald-400',
  },
  // A mode, not a level: the W13 runs it 0..3 and its screen names the setting
  // in words ("Build"), which telemetry does not carry. The number is shown as
  // published rather than guessed at, so it reads as a position on the dial.
  //
  // Which position 0 is remains unknown, and the widget treats an unsigned 0 as
  // off - right if 0 is the car's off mode, wrong if it is an ordinary one.
  // Resolving it needs a capture that sweeps this dial with its screen
  // photographed at each step; the one sweep so far did not.
  {
    key: 'dcMGUKDeployMode',
    labelKey: 'system.deployMode',
    shortKey: 'system.deployMode.short',
    precision: 0,
    chip: 'bg-orange-700',
    outline: 'inset-ring-orange-500',
  },
  // There is no left weight jacker. The device raises and lowers the right rear
  // ride height, so iRacing publishes dcWeightJackerRight alone — confirmed by
  // L061N on #723 and borne out by the recorded sessions, where the key appears
  // on the IR18 and dcWeightJackerLeft appears on nothing. A row for it could
  // only ever sit blank, so it is not offered.
  {
    key: 'dcWeightJackerRight',
    labelKey: 'system.weightJacker',
    shortKey: 'system.weightJacker.short',
    precision: 0,
    // Runs -20..20 in 41 steps, confirmed by sweeping it in the IR18 at
    // Daytona, and 0 is the middle of that range rather than the bottom of it.
    // Declared rather than inferred because the processor otherwise learns a
    // scale is signed only once it sees a negative: a jacker sat at its neutral
    // setting would read as switched off until the driver first wound it the
    // other way — and on a road course, where the setup locks it to 0 for the
    // whole session, it never would. The Monza capture shows exactly that, 0
    // for every frame.
    signed: true,
    chip: 'bg-stone-700',
    outline: 'inset-ring-stone-500',
  },
];

/**
 * Rows shown by default: the adjustments most cars with any assists expose.
 * Everything else is available in settings but off, so a GT3 driver is not
 * given a column of empty differential rows.
 */
export const DEFAULT_CAR_SYSTEM_ROWS: readonly string[] = [
  'dcBrakeBias',
  'dcABS',
  'dcTractionControl',
  'dcTractionControl2',
  'dcThrottleShape',
];

/**
 * A car-specific name for an adjustment, replacing the catalogue's generic one.
 *
 * iRacing does not publish a channel per physical control. It publishes a fixed
 * set of `dc*` variables and each car wires its own dials to whichever ones fit,
 * so the same channel can carry a different control from one car to the next.
 * `dcABS` is ABS on a GT3 car and brake migration on a GTP one;
 * `dcPeakBrakeBias` is a rear brake valve on one car and brake migration on
 * another.
 *
 * Only the two names are overridden. The telemetry key stays the identity of
 * the row: it is what `CarSystemsConfig.rows` persists and what
 * `DEFAULT_CAR_SYSTEM_ROWS` lists, so a driver who enabled a row keeps it when
 * they switch cars, and it is simply named differently.
 *
 * The chip colour deliberately stays put too, even where the renamed control
 * belongs to a different system - a car that calls dcABS brake migration keeps
 * the green chip rather than taking braking's red. The widget's promise is that
 * a column holds its position and its look from car to car, which is what lets
 * a driver find it without reading it; a colour that moved on a car change
 * would cost more than the taxonomy gains. Precision and unit stay for the
 * plainer reason that they describe the channel, which has not changed.
 */
export interface CarSystemLabelOverride {
  labelKey: string;
  shortKey: string;
}

/**
 * Car paths are matched case-insensitively and ignoring punctuation, matching
 * how `carData.ts` resolves the bundled tachometer data. `CarPath` is stable
 * for a given car but its exact spelling is not worth depending on.
 */
export const normalizeCarPath = (carPath: string): string =>
  carPath.toLowerCase().replace(/[^a-z0-9]/g, '');

// These cars publish dcBrakeBias without a driver-adjustable bias dial.
// The Clio and 420R have a separate rear brake valve (dcPeakBrakeBias).
const FIXED_BRAKE_BIAS_CARS = new Set([
  'toyotagr86',
  'renaultcliocup',
  'caterhamcaterham420r',
  // Provisional: both G87 captures show 50% and no bias in the setup.
  'bmwm2g87',
]);

export const carHasFixedBrakeBias = (carPath: string | undefined): boolean =>
  !!carPath && FIXED_BRAKE_BIAS_CARS.has(normalizeCarPath(carPath));

/**
 * Per-car renames, keyed by normalized `DriverInfo.Drivers[].CarPath`, then by
 * telemetry key.
 *
 * Deliberately sparse. A car absent from this table gets the catalogue label,
 * which is the right answer for the overwhelming majority — so a new iRacing
 * car is named sensibly on release rather than blank, and only genuine
 * deviations need an entry.
 *
 * A wrong rename here is worse than a generic name, because the driver has no
 * way to tell it is wrong. So an entry needs either a capture showing the
 * channel move when that dial moved, or a named source plus a note saying it is
 * provisional and what would confirm it. Nothing goes in on inference from a
 * car's spec sheet alone.
 */
export const CAR_SYSTEM_LABEL_OVERRIDES: Readonly<
  Record<string, Readonly<Record<string, CarSystemLabelOverride>>>
> = {
  // Every entry below was established the same way: the driver swept one dial
  // at a time with a pause between, and photographed the car's in-car
  // adjustment screen at the end. Matching each channel's final in-car value
  // against that photograph named all of them at once - seven of seven on each
  // of the Cadillac, the Porsche and the W13, which is not a coincidence any
  // other assignment survives.

  // GTP cars have no ABS to adjust. dcABS is the brake bias migration dial,
  // and the separate dcBrakeMisc alongside it is the brake bias target. The two
  // were swept independently and never moved on the same frame.
  cadillacvseriesrgtp: {
    dcABS: {
      labelKey: 'system.brakeMigration',
      shortKey: 'system.brakeMigration.short',
    },
    dcTractionControl: {
      labelKey: 'system.tcSlip',
      shortKey: 'system.tcSlip.short',
    },
    dcTractionControl2: {
      labelKey: 'system.tcGain',
      shortKey: 'system.tcGain.short',
    },
  },
  porsche963gtp: {
    dcABS: {
      labelKey: 'system.brakeMigration',
      shortKey: 'system.brakeMigration.short',
    },
    dcTractionControl: {
      labelKey: 'system.tcSlip',
      shortKey: 'system.tcSlip.short',
    },
    dcTractionControl2: {
      labelKey: 'system.tcGain',
      shortKey: 'system.tcGain.short',
    },
  },
  // PROVISIONAL - the capture matches the class, the photograph is missing.
  //
  // This car's recorded session has the GTP signature exactly: dcABS running
  // negative (-5..-2) with a dcBrakeMisc alongside it, which no GT3 car
  // publishes at all. On that evidence it is the same dial as on the Cadillac
  // and the Porsche. It is flagged because the in-car screen was never
  // photographed for it, so unlike its two classmates the naming is reasoned
  // rather than read. Confirm by photographing the black box.
  bmwlmdh: {
    dcABS: {
      labelKey: 'system.brakeMigration',
      shortKey: 'system.brakeMigration.short',
    },
  },
  // The one car seen using the valve channel for something else. The Clio and
  // the TCR both carry it as a rear brake valve, which is why that is the
  // catalogue name and this is the override rather than the other way round.
  mercedesw13: {
    dcPeakBrakeBias: {
      labelKey: 'system.brakeMigration',
      shortKey: 'system.brakeMigration.short',
    },
  },
  // The IR18 has no fuel mixture dial. The channel carries its engine map.
  dallarair18: {
    dcFuelMixture: {
      labelKey: 'system.engineMap',
      shortKey: 'system.engineMap.short',
    },
  },
};

/** The catalogue entry for a key, renamed if the current car renames it. */
export const resolveCarSystemDefinition = (
  definition: CarSystemDefinition,
  carPath: string | undefined
): CarSystemDefinition => {
  if (!carPath) return definition;
  const override =
    CAR_SYSTEM_LABEL_OVERRIDES[normalizeCarPath(carPath)]?.[definition.key];
  return override ? { ...definition, ...override } : definition;
};

/**
 * Cars that rename a given adjustment, for settings to mention. Settings is a
 * global screen rather than a per-car one, so it keeps the catalogue name and
 * uses this only to warn that the name varies.
 */
export const carSystemIsRenamedSomewhere = (key: string): boolean =>
  Object.values(CAR_SYSTEM_LABEL_OVERRIDES).some((car) => key in car);
