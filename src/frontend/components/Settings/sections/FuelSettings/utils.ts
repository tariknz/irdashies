export const generateId = () => Math.random().toString(36).substring(2, 9);

/** `labelKey` is a translation key. */
export const AVAILABLE_WIDGETS_FUEL: { id: string; labelKey: string }[] = [
  { id: 'fuelHeader', labelKey: 'settings.element.header' },
  { id: 'fuelConfidence', labelKey: 'settings.element.confidence' },
  { id: 'fuelGauge', labelKey: 'settings.element.gauge' },
  { id: 'fuelGrid', labelKey: 'settings.element.consumptionGrid' },
  { id: 'fuelPitRejoin', labelKey: 'settings.pitRejoin.title' },
  { id: 'fuelScenarios', labelKey: 'settings.element.pitScenarios' },
  { id: 'fuelTargetMessage', labelKey: 'settings.element.targetMessage' },
  { id: 'fuelAtFinish', labelKey: 'settings.element.fuelAtEnd' },
  { id: 'fuelGraph', labelKey: 'settings.history.title' },
  { id: 'fuelTimeEmpty', labelKey: 'settings.element.timeEmpty' },
  { id: 'fuelEconomyPredict', labelKey: 'settings.element.economyPredict' },
];
