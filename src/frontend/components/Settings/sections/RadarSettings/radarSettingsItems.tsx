import type { ReactNode } from 'react';
import {
  DEFAULT_RADAR_TUNING,
  getWidgetDefaultConfig,
  getWidgetManifest,
  type PropertySpec,
  type PropertySpecs,
  type RadarConfig,
  type RadarTuning,
} from '@irdashies/types';
import logger from '@irdashies/utils/logger';
import type { Translate } from '@irdashies/i18n';
import { SessionVisibility } from '../../components/SessionVisibility';
import { SettingButtonGroupRow } from '../../components/SettingButtonGroupRow';
import { SettingSelectRow } from '../../components/SettingSelectRow';
import { SettingSliderRow } from '../../components/SettingSliderRow';
import {
  SettingCheckboxRow,
  SettingToggleRow,
} from '../../components/SettingToggleRow';
import {
  ClassSizeRows,
  ColorPickRow,
  ColorRow,
  CustomColorRow,
  hex,
  NumberRow,
} from './controls';
import { ConfigJson } from './RadarDevTools';
import { ArcEventCard } from './ArcControls';

export const RADAR_DEFAULTS = getWidgetDefaultConfig('radar');

/** 0 basic, 1 advanced, 2 dev: an item shows at its level and above. */
export type SettingsLevel = 0 | 1 | 2;

export interface ItemContext {
  t: Translate;
  /** The config as the profile being edited sees it. */
  view: RadarConfig;
  set: (change: Partial<RadarConfig>) => void;
  /** The stored config, both profiles, and its unrouted setter. */
  config: RadarConfig;
  setConfig: (change: Partial<RadarConfig>) => void;
  setTuning: (change: Partial<RadarTuning>) => void;
}

type ItemText = (t: Translate) => string;

export interface RadarSettingItem {
  id: string;
  level: SettingsLevel;
  /** Also what the search matches, with the description. */
  title: ItemText;
  description?: ItemText;
  /** Settings this row edits, for the changed marker and the resets. */
  keys?: (keyof RadarConfig)[];
  tuningKeys?: (keyof RadarTuning)[];
  /** Left out while a setting it depends on is off. */
  hidden?: (view: RadarConfig) => boolean;
  render: (ctx: ItemContext) => ReactNode;
}

export type RadarSectionGroup = 'radar' | 'modules' | 'other' | 'dev';

export interface RadarSettingSection {
  id: string;
  title: ItemText;
  /** Where the section sits in the side list. */
  group: RadarSectionGroup;
  /** One line under the title. */
  summary?: ItemText;
  /**
   * The module's on/off switch, shown in the section header. While it is
   * off the section's settings are hidden.
   */
  master?: BooleanKey;
  /** The module's rim arc, set in the Arcs section and linked from here. */
  arc?: { on: BooleanKey; style: ArcStyleKey };
  dev?: boolean;
  items: RadarSettingItem[];
}

type BooleanKey = {
  [K in keyof RadarConfig]: RadarConfig[K] extends boolean ? K : never;
}[keyof RadarConfig];
type NumberKey = {
  [K in keyof RadarConfig]: RadarConfig[K] extends number ? K : never;
}[keyof RadarConfig];

/** Keys whose manifest spec is missing or of the wrong kind (a spec test keeps this empty). */
export const RADAR_MISSING_SPECS: string[] = [];

/**
 * Description and range of a config setting live in the manifest, and its
 * texts under the same names in the translation file.
 * A missing spec hides that one row instead of failing the whole page.
 */
const specOf = <T extends PropertySpec['type']>(key: string, type: T) => {
  const specs: PropertySpecs = getWidgetManifest('radar')?.properties ?? {};
  const spec = specs[key];
  if (spec?.type === type) return spec as Extract<PropertySpec, { type: T }>;
  RADAR_MISSING_SPECS.push(key);
  logger.warn(`radar: no ${type} property ${key}`);
  return undefined;
};

const hiddenItem = (key: string): RadarSettingItem => ({
  id: key,
  level: 2,
  title: () => key,
  hidden: () => true,
  render: () => null,
});

const specLabel =
  (key: string): ItemText =>
  (t) =>
    t(`manifest.${key}.label`);

const specDescription = (
  key: string,
  spec: PropertySpec
): ItemText | undefined =>
  spec.description ? (t) => t(`manifest.${key}.description`) : undefined;

const toggle = (
  level: SettingsLevel,
  key: BooleanKey,
  hidden?: RadarSettingItem['hidden']
): RadarSettingItem => {
  const spec = specOf(key, 'boolean');
  if (!spec) return hiddenItem(key);
  const title = specLabel(key);
  const description = specDescription(key, spec);
  const Row = hidden ? SettingCheckboxRow : SettingToggleRow;
  return {
    id: key,
    level,
    title,
    description,
    keys: [key],
    hidden,
    render: ({ t, view, set }) => (
      <Row
        title={title(t)}
        description={description?.(t)}
        enabled={view[key]}
        onToggle={(value) => set({ [key]: value })}
      />
    ),
  };
};

const slider = (
  level: SettingsLevel,
  key: NumberKey,
  hidden?: RadarSettingItem['hidden']
): RadarSettingItem => {
  const spec = specOf(key, 'number');
  if (spec?.control === 'input') {
    RADAR_MISSING_SPECS.push(key);
    logger.warn(`radar: ${key} is not a slider`);
  }
  if (!spec || spec.control === 'input') return hiddenItem(key);
  const { min, max, step, units } = spec;
  const title = specLabel(key);
  const description = specDescription(key, spec);
  return {
    id: key,
    level,
    title,
    description,
    keys: [key],
    hidden,
    render: ({ t, view, set }) => (
      <SettingSliderRow
        title={title(t)}
        description={description?.(t)}
        value={view[key]}
        min={min}
        max={max}
        step={step}
        units={units}
        onChange={(value) => set({ [key]: value })}
      />
    ),
  };
};

type NumericTuningKey = {
  [K in keyof RadarTuning]: RadarTuning[K] extends number ? K : never;
}[keyof RadarTuning];

const tuningNumber = (
  key: NumericTuningKey,
  descriptionKey: string,
  min: number,
  max: number,
  step: number
): RadarSettingItem => ({
  id: `tuning.${key}`,
  level: 2,
  title: () => key,
  description: (t) => t(descriptionKey),
  tuningKeys: [key],
  render: ({ t, view, setTuning }) => (
    <NumberRow
      title={key}
      description={t(descriptionKey)}
      value={view.tuning[key]}
      min={min}
      max={max}
      step={step}
      onChange={(value) => setTuning({ [key]: value })}
    />
  ),
});

const tuningToggle = (
  key: 'debugLabels' | 'showFrameTime',
  titleKey: string,
  descriptionKey: string
): RadarSettingItem => ({
  id: `tuning.${key}`,
  level: 2,
  title: (t) => t(titleKey),
  description: (t) => t(descriptionKey),
  tuningKeys: [key],
  render: ({ t, view, setTuning }) => (
    <SettingToggleRow
      title={t(titleKey)}
      description={t(descriptionKey)}
      enabled={view.tuning[key]}
      onToggle={(value) => setTuning({ [key]: value })}
    />
  ),
});

/** Every session, Warmup included, which the other widgets leave out. */
const RADAR_SESSIONS = [
  'race',
  'loneQualify',
  'openQualify',
  'practice',
  'warmup',
  'offlineTesting',
] as const satisfies readonly (keyof RadarConfig['sessionVisibility'])[];

const autoHideOff = (view: RadarConfig) => !view.autoHide;

/** Warn early, normally or late: bumper gaps for the amber warning. */
const SENSITIVITY = [
  { labelKey: 'settings.urgency.early', value: '10' },
  {
    labelKey: 'settings.urgency.normal',
    value: String(RADAR_DEFAULTS.cautionDistance),
  },
  { labelKey: 'settings.urgency.late', value: '4' },
];

const PALETTES = {
  standard: { closeColor: 0xf59e0b, alongsideColor: 0xef4444 },
  // Blue and orange stay apart for red-green colour blindness.
  colourBlind: { closeColor: 0x38bdf8, alongsideColor: 0xf97316 },
} as const;

export type ArcStyleKey = 'warningArcStyle' | 'diveArcStyle' | 'hazardArcStyle';

/** On/off and the look of one event's arc, with pictures to pick from. */
const arcCard = (
  key: BooleanKey,
  styleKey: ArcStyleKey,
  module: BooleanKey,
  moduleTitleKey: string,
  descriptionKey: string,
  bearing: number
): RadarSettingItem => ({
  id: key,
  level: 0,
  title: (t) => t('settings.moduleArc.title', { module: t(moduleTitleKey) }),
  description: (t) => t(descriptionKey),
  keys: [key, styleKey],
  render: ({ t, view, set }) => (
    <ArcEventCard
      title={t(moduleTitleKey)}
      description={t(descriptionKey)}
      enabled={view[key]}
      onToggle={(value) => set({ [key]: value })}
      style={view[styleKey]}
      onStyle={(value) => set({ [styleKey]: value })}
      moduleOff={!view[module]}
      moduleName={t(moduleTitleKey)}
      color={hex(view.alongsideColor)}
      bearing={bearing}
      thickness={view.arcThickness}
    />
  ),
});

/** The span of one event's arc, as a pair of sliders. */
const arcLength = (
  minKey: NumberKey,
  maxKey: NumberKey,
  moduleTitleKey: string,
  arcKey: BooleanKey,
  module: BooleanKey,
  descriptionKey = 'settings.arcLength.description'
): RadarSettingItem => ({
  id: minKey,
  level: 1,
  title: (t) => t('settings.arcLength.title', { module: t(moduleTitleKey) }),
  description: (t) => t(descriptionKey),
  keys: [minKey, maxKey],
  hidden: (view) => !view[arcKey] || !view[module],
  render: ({ t, view, set }) => (
    <div className="space-y-2 pl-3 border-l-2 border-slate-700">
      <SettingSliderRow
        title={t('settings.arcLength.smallest', { module: t(moduleTitleKey) })}
        description={t(descriptionKey)}
        value={view[minKey]}
        units="°"
        min={2}
        max={30}
        step={1}
        onChange={(value) =>
          set({ [minKey]: value, [maxKey]: Math.max(view[maxKey], value) })
        }
      />
      <SettingSliderRow
        title={t('settings.arcLength.largest', { module: t(moduleTitleKey) })}
        value={view[maxKey]}
        units="°"
        min={4}
        max={45}
        step={1}
        onChange={(value) =>
          set({ [maxKey]: value, [minKey]: Math.min(view[minKey], value) })
        }
      />
    </div>
  ),
});

export const RADAR_SECTIONS: RadarSettingSection[] = [
  {
    id: 'visibility',
    title: (t) => t('settings.whenToShow'),
    group: 'radar',
    items: [
      {
        id: 'autoHide',
        level: 0,
        title: (t) => t('settings.showRadar.title'),
        description: (t) => t('settings.showRadar.description'),
        keys: ['autoHide'],
        render: ({ t, view, set }) => (
          <SettingButtonGroupRow
            title={t('settings.showRadar.title')}
            description={t('settings.showRadar.description')}
            value={view.autoHide ? 'near' : 'always'}
            options={[
              { label: t('settings.showRadar.always'), value: 'always' },
              { label: t('settings.showRadar.whenCarNear'), value: 'near' },
            ]}
            onChange={(value) => set({ autoHide: value === 'near' })}
          />
        ),
      },
      {
        id: 'showDistance',
        level: 1,
        title: (t) => t('settings.showWithin.title'),
        description: (t) => t('settings.showWithin.description'),
        keys: ['showDistance'],
        hidden: autoHideOff,
        render: ({ t, view, set }) => (
          <SettingSliderRow
            title={t('settings.showWithin.title')}
            description={t('settings.showWithin.description')}
            value={view.showDistance}
            units={t('common:unit.metre')}
            min={5}
            max={100}
            step={1}
            onChange={(value) =>
              set({
                showDistance: value,
                hideDistance: Math.max(view.hideDistance, value),
              })
            }
          />
        ),
      },
      {
        id: 'hideDistance',
        level: 1,
        title: (t) => t('settings.hideBeyond.title'),
        description: (t) => t('settings.hideBeyond.description'),
        keys: ['hideDistance'],
        hidden: autoHideOff,
        render: ({ t, view, set }) => (
          <SettingSliderRow
            title={t('settings.hideBeyond.title')}
            description={t('settings.hideBeyond.description')}
            value={view.hideDistance}
            units={t('common:unit.metre')}
            min={view.showDistance}
            max={120}
            step={1}
            onChange={(value) => set({ hideDistance: value })}
          />
        ),
      },
      slider(1, 'fadeSeconds'),
      toggle(0, 'showOnlyWhenOnTrack'),
      toggle(0, 'hideInPitBox'),
      toggle(1, 'hideInPit'),
      {
        id: 'sessionVisibility',
        level: 0,
        title: (t) => t('settings.sessions.title'),
        description: (t) => t('settings.sessions.description'),
        keys: ['sessionVisibility'],
        render: ({ t, view, set }) => (
          <div className="space-y-3">
            <h4 className="text-md font-medium text-slate-300">
              {t('settings.sessions.title')}
            </h4>
            <SessionVisibility
              sessionVisibility={view.sessionVisibility}
              sessions={RADAR_SESSIONS}
              handleConfigChange={(change) =>
                set(change as Partial<RadarConfig>)
              }
            />
          </div>
        ),
      },
    ],
  },
  {
    id: 'look',
    title: (t) => t('common:settingsPage.look'),
    group: 'radar',
    items: [
      slider(0, 'range'),
      {
        id: 'background',
        level: 0,
        title: (t) => t('common:settingsPage.backgroundOpacity'),
        keys: ['background'],
        render: ({ t, view, set }) => (
          <SettingSliderRow
            title={t('common:settingsPage.backgroundOpacity')}
            value={view.background.opacity}
            units="%"
            min={0}
            max={100}
            step={5}
            onChange={(value) => set({ background: { opacity: value } })}
          />
        ),
      },
      toggle(0, 'showTrackMap'),
      slider(1, 'mapOpacity', (view) => !view.showTrackMap),
      slider(1, 'trackWidth', (view) => !view.showTrackMap),
      toggle(0, 'showCarNumbers'),
      {
        id: 'rivalColorMode',
        level: 0,
        title: (t) => t('settings.rivalColour.title'),
        description: (t) => t('settings.rivalColour.description'),
        keys: ['rivalColorMode'],
        render: ({ t, view, set }) => (
          <SettingSelectRow
            title={t('settings.rivalColour.title')}
            description={t('settings.rivalColour.description')}
            value={view.rivalColorMode}
            options={[
              { label: t('settings.rivalColour.licence'), value: 'safety' },
              { label: t('settings.rivalColour.carClass'), value: 'class' },
              { label: t('settings.preset.custom'), value: 'custom' },
            ]}
            onChange={(value) => set({ rivalColorMode: value })}
          />
        ),
      },
      {
        id: 'rivalCustomColor',
        level: 0,
        title: (t) => t('settings.rivalFill.title'),
        keys: ['rivalCustomColor'],
        hidden: (view) => view.rivalColorMode !== 'custom',
        render: ({ view, set }) => (
          <CustomColorRow
            value={view.rivalCustomColor}
            playerColor={view.playerColor}
            onChange={(value) => set({ rivalCustomColor: value })}
          />
        ),
      },
      {
        id: 'playerColor',
        level: 1,
        title: (t) => t('settings.yourCar'),
        keys: ['playerColor'],
        render: ({ t, view, set }) => (
          <ColorRow
            title={t('settings.yourCar')}
            value={view.playerColor}
            onChange={(value) => set({ playerColor: value })}
          />
        ),
      },
      slider(1, 'edgeFade'),
      toggle(1, 'showRings'),
      slider(1, 'ringSpacing', (view) => !view.showRings),
      toggle(1, 'showCrosshair'),
      toggle(0, 'axisMotion', (view) => !view.showCrosshair),
      slider(
        1,
        'axisDashLength',
        (view) => !view.showCrosshair || !view.axisMotion
      ),
      slider(1, 'axisSpeed', (view) => !view.showCrosshair || !view.axisMotion),
    ],
  },
  {
    id: 'arcs',
    title: (t) => t('settings.arcs.title'),
    group: 'radar',
    summary: (t) => t('settings.arcs.summary'),
    items: [
      slider(0, 'arcThickness'),
      arcCard(
        'warningArcs',
        'warningArcStyle',
        'showWarnings',
        'settings.closeCars',
        'settings.closeCars.arc.description',
        Math.PI
      ),
      arcLength(
        'arcMinDeg',
        'arcMaxDeg',
        'settings.closeCars',
        'warningArcs',
        'showWarnings'
      ),
      arcCard(
        'diveArcs',
        'diveArcStyle',
        'showDiveWarning',
        'settings.diveBomb',
        'settings.diveBomb.arc.description',
        Math.PI * 0.62
      ),
      arcLength(
        'diveArcMinDeg',
        'diveArcMaxDeg',
        'settings.diveBomb',
        'diveArcs',
        'showDiveWarning'
      ),
      arcCard(
        'hazardArcs',
        'hazardArcStyle',
        'showHazards',
        'settings.hazardsAhead',
        'settings.hazardsAhead.arc.description',
        -Math.PI / 2
      ),
      arcLength(
        'hazardArcMinDeg',
        'hazardArcMaxDeg',
        'settings.hazardsAhead',
        'hazardArcs',
        'showHazards',
        'settings.hazardsAhead.arcLength.description'
      ),
    ],
  },
  {
    id: 'warnings',
    title: (t) => t('settings.closeCars'),
    group: 'modules',
    summary: (t) => t('settings.closeCars.summary'),
    master: 'showWarnings',
    arc: { on: 'warningArcs', style: 'warningArcStyle' },
    items: [
      {
        id: 'sensitivity',
        level: 0,
        title: (t) => t('settings.warn.title'),
        description: (t) => t('settings.warn.description'),
        keys: ['cautionDistance'],
        hidden: (view) => !view.showWarnings,
        render: ({ t, view, set }) => (
          <SettingButtonGroupRow
            title={t('settings.warn.title')}
            description={t('settings.warn.description')}
            value={String(view.cautionDistance)}
            options={SENSITIVITY.map(({ labelKey, value }) => ({
              label: t(labelKey),
              value,
            }))}
            onChange={(value) => set({ cautionDistance: Number(value) })}
          />
        ),
      },
      slider(1, 'cautionDistance', (view) => !view.showWarnings),
      toggle(1, 'showGapLabel', (view) => !view.showWarnings),
      {
        id: 'warningColors',
        level: 1,
        title: (t) => t('settings.warningColours.title'),
        description: (t) => t('settings.warningColours.description'),
        keys: ['closeColor', 'alongsideColor'],
        hidden: (view) => !view.showWarnings,
        render: ({ t, view, set }) => (
          <div className="space-y-3">
            <ColorPickRow
              title={t('settings.warningColours.close')}
              value={view.closeColor}
              onChange={(value) => set({ closeColor: value })}
            />
            <ColorPickRow
              title={t('settings.warningColours.alongside')}
              value={view.alongsideColor}
              onChange={(value) => set({ alongsideColor: value })}
            />
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                className="px-3 py-1 text-sm bg-settings-control hover:bg-settings-hover text-slate-300 rounded-md"
                onClick={() => set(PALETTES.standard)}
              >
                {t('settings.warningColours.standard')}
              </button>
              <button
                type="button"
                className="px-3 py-1 text-sm bg-settings-control hover:bg-settings-hover text-slate-300 rounded-md"
                onClick={() => set(PALETTES.colourBlind)}
              >
                {t('settings.warningColours.colourBlindFriendly')}
              </button>
            </div>
          </div>
        ),
      },
      slider(1, 'pulseHz', (view) => !view.showWarnings),
    ],
  },
  {
    id: 'overlap',
    title: (t) => t('settings.overlap.title'),
    group: 'modules',
    summary: (t) => t('settings.overlap.summary'),
    master: 'showOverlap',
    items: [
      {
        id: 'overlapThreshold',
        level: 0,
        title: (t) => t('settings.roomOwedFrom.title'),
        description: (t) => t('settings.roomOwedFrom.description'),
        keys: ['overlapThreshold'],
        hidden: (view) => !view.showOverlap,
        render: ({ t, view, set }) => (
          <SettingButtonGroupRow
            title={t('settings.roomOwedFrom.title')}
            description={t('settings.roomOwedFrom.description')}
            value={view.overlapThreshold}
            options={[
              {
                label: t('settings.roomOwedFrom.rearWheel'),
                value: 'rearWheel',
              },
              { label: t('settings.roomOwedFrom.door'), value: 'door' },
              {
                label: t('settings.roomOwedFrom.frontWheel'),
                value: 'frontWheel',
              },
            ]}
            onChange={(value) =>
              set({
                overlapThreshold: value as RadarConfig['overlapThreshold'],
              })
            }
          />
        ),
      },
      toggle(1, 'overlapShowPercent', (view) => !view.showOverlap),
    ],
  },
  {
    id: 'dive',
    title: (t) => t('settings.diveBomb'),
    group: 'modules',
    summary: (t) => t('settings.diveBomb.summary'),
    master: 'showDiveWarning',
    arc: { on: 'diveArcs', style: 'diveArcStyle' },
    items: [
      slider(1, 'diveMinClosingKmh', (view) => !view.showDiveWarning),
      slider(1, 'diveWarnSeconds', (view) => !view.showDiveWarning),
      toggle(1, 'diveGhost', (view) => !view.showDiveWarning),
      toggle(1, 'diveShowClosing', (view) => !view.showDiveWarning),
    ],
  },
  {
    id: 'hazards',
    title: (t) => t('settings.hazardsAhead'),
    group: 'modules',
    summary: (t) => t('settings.hazardsAhead.summary'),
    master: 'showHazards',
    arc: { on: 'hazardArcs', style: 'hazardArcStyle' },
    items: [
      slider(0, 'hazardRange', (view) => !view.showHazards),
      slider(1, 'hazardBlinkDistance', (view) => !view.showHazards),
      toggle(1, 'hazardCrash', (view) => !view.showHazards),
      toggle(1, 'hazardSlow', (view) => !view.showHazards),
      toggle(1, 'hazardOff', (view) => !view.showHazards),
      toggle(0, 'hazardShowLabel', (view) => !view.showHazards),
      toggle(1, 'hazardShowSpeed', (view) => !view.showHazards),
    ],
  },
  {
    id: 'sizes',
    title: (t) => t('settings.carSizes'),
    group: 'other',
    items: [
      toggle(1, 'sizeByClass'),
      slider(1, 'carLength'),
      slider(1, 'carWidth'),
      {
        id: 'classSizes',
        level: 1,
        title: (t) => t('settings.classSizes.title'),
        description: (t) => t('settings.classSizes.description'),
        keys: ['classSizes'],
        hidden: (view) => !view.sizeByClass,
        render: ({ view, set }) => (
          <ClassSizeRows
            classSizes={view.classSizes}
            fallback={{ length: view.carLength, width: view.carWidth }}
            onChange={(classSizes) => set({ classSizes })}
          />
        ),
      },
    ],
  },
  {
    id: 'processing',
    group: 'dev',
    title: (t) => t('settings.processing.title'),
    dev: true,
    items: [
      tuningNumber(
        'speedSmoothing',
        'settings.processing.speedSmoothing',
        0.05,
        1,
        0.05
      ),
      tuningNumber(
        'extrapolationS',
        'settings.processing.extrapolation',
        0,
        0.5,
        0.01
      ),
      tuningNumber('laneRate', 'settings.processing.laneSlide', 0.5, 20, 0.5),
      tuningNumber('laneGapM', 'settings.processing.laneWidth', 0, 3, 0.1),
      tuningNumber(
        'overlapSearchM',
        'settings.processing.spotterRange',
        5.5,
        20,
        0.5
      ),
      tuningNumber(
        'gridMaxSpeedMs',
        'settings.processing.gridSpeed',
        0,
        10,
        0.5
      ),
      tuningNumber('minLabelPx', 'settings.processing.minNumberSize', 4, 20, 1),
    ],
  },
  {
    id: 'debug',
    group: 'dev',
    title: (t) => t('settings.debug.title'),
    dev: true,
    items: [
      tuningToggle(
        'debugLabels',
        'settings.debug.carIndex.title',
        'settings.debug.carIndex.description'
      ),
      tuningToggle(
        'showFrameTime',
        'settings.debug.frameTime.title',
        'settings.debug.frameTime.description'
      ),
    ],
  },
  {
    id: 'tools',
    group: 'dev',
    title: (t) => t('settings.tools'),
    dev: true,
    items: [
      {
        id: 'json',
        level: 2,
        title: (t) => t('settings.exportImport'),
        description: (t) => t('settings.exportImport.description'),
        render: ({ config, setConfig }) => (
          <ConfigJson config={config} onApply={setConfig} />
        ),
      },
    ],
  },
];

/** Looks to start from; each sets these and leaves the rest alone. */
export const RADAR_PRESETS: {
  id: string;
  title: ItemText;
  description: ItemText;
  values: Partial<RadarConfig>;
}[] = [
  {
    id: 'minimal',
    title: (t) => t('settings.preset.minimal.title'),
    description: (t) => t('settings.preset.minimal.description'),
    values: {
      showTrackMap: false,
      showRings: false,
      showCrosshair: false,
      showCarNumbers: false,
      background: { opacity: 25 },
      edgeFade: 50,
    },
  },
  {
    id: 'standard',
    title: (t) => t('settings.preset.standard.title'),
    description: (t) => t('settings.preset.standard.description'),
    values: {},
  },
  {
    id: 'detailed',
    title: (t) => t('settings.preset.detailed.title'),
    description: (t) => t('settings.preset.detailed.description'),
    values: {
      showTrackMap: true,
      mapOpacity: 55,
      showRings: true,
      showCrosshair: true,
      showCarNumbers: true,
      background: { opacity: 65 },
      edgeFade: 20,
    },
  },
];

const PRESET_KEYS = [
  'showTrackMap',
  'mapOpacity',
  'showRings',
  'showCrosshair',
  'showCarNumbers',
  'background',
  'edgeFade',
] as const satisfies readonly (keyof RadarConfig)[];

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

export const presetChange = (
  preset: (typeof RADAR_PRESETS)[number]
): Partial<RadarConfig> =>
  Object.fromEntries(
    PRESET_KEYS.map((key) => [key, preset.values[key] ?? RADAR_DEFAULTS[key]])
  );

/** The preset the view matches, if any. */
export const matchingPreset = (view: RadarConfig) =>
  RADAR_PRESETS.find((preset) =>
    PRESET_KEYS.every((key) =>
      same(view[key], preset.values[key] ?? RADAR_DEFAULTS[key])
    )
  );

export const isChanged = (item: RadarSettingItem, view: RadarConfig) =>
  (item.keys ?? []).some((key) => !same(view[key], RADAR_DEFAULTS[key])) ||
  (item.tuningKeys ?? []).some(
    (key) => view.tuning[key] !== DEFAULT_RADAR_TUNING[key]
  );

export const resetChange = (
  items: readonly RadarSettingItem[],
  view: RadarConfig
): Partial<RadarConfig> => {
  const change: Partial<RadarConfig> = {};
  const tuning = { ...view.tuning };
  let tuningChanged = false;
  for (const item of items) {
    for (const key of item.keys ?? []) {
      (change as Record<string, unknown>)[key] = RADAR_DEFAULTS[key];
    }
    for (const key of item.tuningKeys ?? []) {
      (tuning as Record<string, unknown>)[key] = DEFAULT_RADAR_TUNING[key];
      tuningChanged = true;
    }
  }
  if (tuningChanged) change.tuning = tuning;
  return change;
};

export const matchesQuery = (
  item: RadarSettingItem,
  section: RadarSettingSection,
  query: string,
  t: Translate
) =>
  !RADAR_MISSING_SPECS.includes(item.id) &&
  `${item.title(t)} ${item.description?.(t) ?? ''} ${section.title(t)}`
    .toLowerCase()
    .includes(query);
