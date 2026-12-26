import { createContext, useContext, type ReactNode } from 'react';
import {
  getPath,
  getWidgetManifest,
  setPath,
  type ConfigPath,
  type PropertySpecs,
  type WidgetConfigMap,
  type WidgetId,
} from '@irdashies/types';
import logger from '@irdashies/utils/logger';
import { useT, type Translate } from '@irdashies/i18n';
import { isTranslatedWidget } from '../../../../locales/translatedWidgets';
import { optionValueKey } from '../../../../locales/valueKey';
import { SettingButtonGroupRow } from './SettingButtonGroupRow';
import { SettingNumberRow } from './SettingNumberRow';
import { SettingSelectRow } from './SettingSelectRow';
import { SettingSliderRow } from './SettingSliderRow';
import { SettingCheckboxRow, SettingToggleRow } from './SettingToggleRow';

interface SettingPropsValue {
  widget: string;
  specs: PropertySpecs;
  config: Record<string, unknown>;
  defaults: Record<string, unknown>;
  onChange: (update: Record<string, unknown>) => void;
}

const SettingPropsContext = createContext<SettingPropsValue | null>(null);

interface SettingPropsProps<T> {
  /** Widget type whose manifest describes the properties. */
  widget: string;
  config: T;
  /** BaseSettingsSection's handleConfigChange (shallow-merges top-level keys). */
  onChange: (update: Partial<T>) => void;
  children: ReactNode;
}

/** Supplies a settings page's config to the SettingProp rows inside it. */
export const SettingProps = <T extends object>({
  widget,
  config,
  onChange,
  children,
}: SettingPropsProps<T>) => {
  const manifest = getWidgetManifest(widget);
  return (
    <SettingPropsContext.Provider
      value={{
        widget,
        specs: manifest?.properties ?? {},
        config: config as Record<string, unknown>,
        defaults: (manifest?.config ?? {}) as Record<string, unknown>,
        onChange: onChange as (update: Record<string, unknown>) => void,
      }}
    >
      {children}
    </SettingPropsContext.Provider>
  );
};

/** Maps a <select>'s string back to the option's original (maybe numeric) value. */
const fromString = (
  options: readonly { value: string | number }[],
  chosen: string
) => options.find((o) => String(o.value) === chosen)?.value;

/**
 * The unit after a number. `samples` is the one that is a word; the others
 * are symbols and the same in every language.
 */
const unitText = (units: string | undefined, t: Translate) =>
  units === ' samples' ? ` ${t('common:unit.samples')}` : units;

const warnedPaths = new Set<string>();

interface SettingPropProps<P extends string = string> {
  path: P;
  /**
   * 'compact' = the inline sub-setting inside a DraggableSettingItem, for
   * toggles and enums. Number inputs keep their own controls.
   */
  variant?: 'row' | 'compact';
  /** Enum options to leave out of the control, e.g. one the running sim lacks. */
  hideOptions?: readonly (string | number)[];
  /** What an enum control shows while the saved value is a hidden option. */
  fallbackValue?: string | number;
}

/**
 * Returns the SettingProp row for one widget, so TypeScript checks every
 * `path` against that widget's config type:
 *
 *   const SettingProp = settingPropFor('wind');
 *   <SettingProp path="background.opacity" />
 */
export const settingPropFor = <K extends WidgetId>(widget: K) => {
  const TypedSettingProp = (
    props: SettingPropProps<ConfigPath<WidgetConfigMap[K]>>
  ) => <SettingPropRow widget={widget} {...props} />;
  return TypedSettingProp;
};

/** One setting row; the control is chosen from the property's manifest spec. */
const SettingPropRow = ({
  widget,
  path,
  variant = 'row',
  hideOptions,
  fallbackValue,
}: SettingPropProps & { widget: string }) => {
  const t = useT(`widgets/${widget as WidgetId}`);
  const ctx = useContext(SettingPropsContext);
  const spec = ctx?.widget === widget ? ctx.specs[path] : undefined;
  if (!ctx || !spec) {
    // Once per widget and path: this runs on every render (e.g. each slider
    // step) and the frontend logger forwards to the main-process log file.
    const key = `${widget}:${path}`;
    if (!warnedPaths.has(key)) {
      warnedPaths.add(key);
      logger.warn('SettingProp: no property spec for', widget, path);
    }
    return null;
  }

  const saved = getPath(ctx.config, path) ?? getPath(ctx.defaults, path);
  const hidden = (option: unknown) =>
    !!hideOptions?.some((value) => value === option);
  const value =
    fallbackValue !== undefined && hidden(saved) ? fallbackValue : saved;
  // A widget that is not translated keeps the English of its manifest, and
  // its English file is not loaded.
  const translated = isTranslatedWidget(widget);
  const options =
    spec.type === 'enum'
      ? spec.options
          .filter((option) => !hidden(option.value))
          .map((option) =>
            translated
              ? {
                  value: option.value,
                  label: t(
                    `manifest.${path}.options.${optionValueKey(option.value)}.label`
                  ),
                }
              : option
          )
      : [];
  const label = translated ? t(`manifest.${path}.label`) : spec.label;
  const description =
    spec.description &&
    (translated ? t(`manifest.${path}.description`) : spec.description);
  // handleConfigChange only merges top-level keys, so send the whole
  // top-level branch with this one leaf changed.
  const change = (next: unknown) => {
    const top = path.split('.')[0];
    ctx.onChange({ [top]: setPath(ctx.config, path, next)[top] });
  };

  if (variant === 'compact' && spec.type === 'boolean') {
    return (
      <SettingCheckboxRow
        title={label}
        enabled={value as boolean}
        onToggle={change}
      />
    );
  }
  if (variant === 'compact' && spec.type === 'enum') {
    return (
      <div className="settings-option-row">
        <span>{label}</span>
        <select
          value={String(value)}
          onChange={(e) => change(fromString(options, e.target.value))}
          aria-label={label}
          className="settings-field"
        >
          {options.map((o) => (
            <option key={o.value} value={String(o.value)}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
    );
  }

  switch (spec.type) {
    case 'number':
      if (spec.control === 'input') {
        return (
          <SettingNumberRow
            compact={variant === 'compact'}
            title={label}
            description={description}
            value={value as number}
            min={spec.min}
            max={spec.max}
            step={spec.step}
            units={translated ? unitText(spec.units, t) : spec.units}
            onChange={change}
          />
        );
      }
      return (
        <SettingSliderRow
          title={label}
          description={description}
          value={value as number}
          min={spec.min}
          max={spec.max}
          step={spec.step}
          units={translated ? unitText(spec.units, t) : spec.units}
          onChange={change}
        />
      );
    case 'enum':
      if (spec.control === 'select') {
        return (
          <SettingSelectRow
            title={label}
            description={description}
            value={String(value)}
            options={options.map((o) => ({ ...o, value: String(o.value) }))}
            onChange={(v) => change(fromString(options, v))}
          />
        );
      }
      return (
        <SettingButtonGroupRow
          title={label}
          description={description}
          value={value as string}
          options={options.map(({ value, label }) => ({
            value: value as string,
            label,
          }))}
          onChange={change}
        />
      );
    case 'boolean':
      return (
        <SettingToggleRow
          title={label}
          description={description}
          enabled={value as boolean}
          onToggle={change}
        />
      );
  }
};
