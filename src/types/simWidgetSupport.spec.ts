import { describe, expect, it } from 'vitest';
import { WIDGET_MAP } from '../frontend/WidgetIndex';
import { widgetItems } from '../frontend/components/Settings/menuItems';
import { SIMULATOR_IDS } from './simulators';
import {
  DEFAULT_SIM_WIDGET_SUPPORT,
  isWidgetDisabledForSim,
  normalizeSimWidgetSupport,
  normalizeSimWidgetSupportVerbose,
  widgetDisabledMessage,
  widgetIncompatibleLabel,
  type SimWidgetSupportConfig,
} from './simWidgetSupport';

const configured: SimWidgetSupportConfig = {
  message: DEFAULT_SIM_WIDGET_SUPPORT.message,
  disabledWidgets: { iracing: [], lmu: ['blindspotmonitor'] },
};

const config = DEFAULT_SIM_WIDGET_SUPPORT;

const allDefaultIds = SIMULATOR_IDS.flatMap(
  (simulator) => config.disabledWidgets[simulator]
);

describe('per-simulator widget support', () => {
  it('names only widgets the settings menu can grey out', () => {
    const inMenu = new Set(
      widgetItems.map((item) => item.widgetType).filter(Boolean)
    );
    expect(allDefaultIds.filter((id) => !inMenu.has(id))).toEqual([]);
  });

  it('disables a widget only under the sim that lists it', () => {
    expect(isWidgetDisabledForSim(configured, 'blindspotmonitor', 'lmu')).toBe(
      true
    );
    expect(
      isWidgetDisabledForSim(configured, 'blindspotmonitor', 'iracing')
    ).toBe(false);
    expect(isWidgetDisabledForSim(configured, 'standings', 'lmu')).toBe(false);
    expect(isWidgetDisabledForSim(configured, 'standings', 'iracing')).toBe(
      false
    );
  });

  it('preserves the shipped simulator compatibility defaults', () => {
    expect(config.disabledWidgets).toEqual({
      iracing: [
        'brakepressure',
        'cruiseodometer',
        'damage',
        'frictioncircle',
        'steeringmeter',
        'stinthistory',
        'suspensionposition',
        'tyrepanel',
      ],
      lmu: [
        'blindspotmonitor',
        'brakepressure',
        'cruiseodometer',
        'steeringmeter',
        'stinthistory',
        'stintplan',
        'strategytimeline',
        'trackclock',
        'wind',
      ],
    });
  });

  it('keeps Damage for LMU only, as iRacing reports no panel damage', () => {
    expect(isWidgetDisabledForSim(config, 'damage', 'iracing')).toBe(true);
    expect(isWidgetDisabledForSim(config, 'damage', 'lmu')).toBe(false);
  });

  it('disables nothing while no simulator is known', () => {
    // Nothing detected yet, or demo mode. Hiding widgets would be guessing at
    // which sim the user is about to run.
    expect(isWidgetDisabledForSim(config, 'blindspotmonitor', null)).toBe(
      false
    );
    expect(isWidgetDisabledForSim(config, 'blindspotmonitor', undefined)).toBe(
      false
    );
    expect(widgetDisabledMessage(config, 'blindspotmonitor', null)).toBeNull();
  });

  it('gives a message only for a widget that is actually disabled', () => {
    expect(widgetDisabledMessage(configured, 'blindspotmonitor', 'lmu')).toBe(
      configured.message
    );
    expect(widgetDisabledMessage(configured, 'standings', 'lmu')).toBeNull();
  });

  it('names the sim in the toggle label', () => {
    expect(widgetIncompatibleLabel('iracing')).toBe('Not iRacing compatible');
    expect(widgetIncompatibleLabel('lmu')).toBe(
      'Not Le Mans Ultimate compatible'
    );
    expect(widgetIncompatibleLabel(null)).toBeNull();
  });

  it('uses whatever the file says, not the defaults', () => {
    const edited = normalizeSimWidgetSupport({
      message: 'Nope',
      disabledWidgets: { iracing: ['standings'], lmu: [] },
    });
    expect(isWidgetDisabledForSim(edited, 'standings', 'iracing')).toBe(true);
    expect(isWidgetDisabledForSim(edited, 'blindspotmonitor', 'lmu')).toBe(
      false
    );
    expect(widgetDisabledMessage(edited, 'standings', 'iracing')).toBe('Nope');
  });

  it('repairs a hand-edited file rather than crashing on it', () => {
    expect(normalizeSimWidgetSupport(undefined)).toEqual(
      DEFAULT_SIM_WIDGET_SUPPORT
    );
    expect(normalizeSimWidgetSupport({}).disabledWidgets.lmu).toEqual(
      DEFAULT_SIM_WIDGET_SUPPORT.disabledWidgets.lmu
    );

    const partial = normalizeSimWidgetSupport({
      disabledWidgets: { iracing: ['standings', 42, null] },
    });
    expect(partial.disabledWidgets.iracing).toEqual(['standings']);
    expect(partial.disabledWidgets.lmu).toEqual(
      DEFAULT_SIM_WIDGET_SUPPORT.disabledWidgets.lmu
    );
    expect(partial.message).toBe(DEFAULT_SIM_WIDGET_SUPPORT.message);

    expect(
      normalizeSimWidgetSupport({ disabledWidgets: { iracing: [], lmu: [] } })
        .disabledWidgets.lmu
    ).toEqual([]);
  });
});

describe('a hand-edited file with a mistake in it', () => {
  it('knows every widget in the build', () => {
    const ids = Object.keys(WIDGET_MAP);
    const { config, problems } = normalizeSimWidgetSupportVerbose({
      disabledWidgets: { iracing: ids, lmu: [] },
    });
    expect(problems.unknownWidgets).toEqual([]);
    expect(config.disabledWidgets.iracing).toEqual(ids);
  });

  it('drops an id no widget answers to, and says which', () => {
    // The mistake this exists for. Kept, it matched nothing and the widget it
    // was meant to hide stayed on screen with nothing said anywhere.
    const { config, problems } = normalizeSimWidgetSupportVerbose({
      disabledWidgets: { iracing: [], lmu: ['fuelcalculator', 'carsystems'] },
    });

    expect(config.disabledWidgets.lmu).toEqual(['carsystems']);
    expect(problems.unknownWidgets).toEqual([
      { simulator: 'lmu', id: 'fuelcalculator' },
    ]);
  });

  it('reports a section that is not a simulator', () => {
    // Worth saying because the fallback is not "disable nothing": a simulator
    // the file does not mention takes the shipped defaults instead.
    const { config, problems } = normalizeSimWidgetSupportVerbose({
      disabledWidgets: { iracing: [], LMU: ['carsystems'] },
    });

    expect(problems.unknownSimulators).toEqual(['LMU']);
    expect(config.disabledWidgets.lmu).toEqual(
      DEFAULT_SIM_WIDGET_SUPPORT.disabledWidgets.lmu
    );
  });

  it('reports nothing when the file is correct', () => {
    const { problems } = normalizeSimWidgetSupportVerbose({
      disabledWidgets: { iracing: [], lmu: ['carsystems'] },
    });

    expect(problems.unknownWidgets).toEqual([]);
    expect(problems.unknownSimulators).toEqual([]);
  });

  it('still disables nothing for an empty list', () => {
    const { config, problems } = normalizeSimWidgetSupportVerbose({
      disabledWidgets: { iracing: [], lmu: [] },
    });

    expect(config.disabledWidgets.lmu).toEqual([]);
    expect(problems.unknownWidgets).toEqual([]);
  });
});
