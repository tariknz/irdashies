import { useMemo } from 'react';
import { useSessionDrivers } from '@irdashies/context';
import { typicalCarSize, type CarSize } from '@irdashies/domain/radar/carSizes';
import { SettingSliderRow } from '../../components/SettingSliderRow';
import { SettingSelectRow } from '../../components/SettingSelectRow';
import { HIGHLIGHT_COLOR_PRESETS } from '../GeneralSettings';
import { paler } from '../../../Radar/radarColors';
import { useT } from '@irdashies/i18n';

const COLOR_OPTIONS = [
  { labelKey: 'settings.rivalFill.white', value: '16777215' },
  ...Array.from(HIGHLIGHT_COLOR_PRESETS.entries()).map(([value, name]) => ({
    labelKey: `common:color.${name.toLowerCase()}`,
    value: String(value),
  })),
];

export const hex = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

export const ColorRow = ({
  title,
  description,
  value,
  onChange,
}: {
  title: string;
  description?: string;
  value: number;
  onChange: (value: number) => void;
}) => {
  const t = useT('widgets/radar');
  return (
    <div className="flex items-center gap-3">
      <span
        className="rounded border-2 border-settings-boundary shrink-0"
        style={{ width: 20, height: 20, backgroundColor: hex(value) }}
      />
      <div className="flex-1">
        <SettingSelectRow
          title={title}
          description={description}
          value={String(value)}
          options={COLOR_OPTIONS.map(({ labelKey, value }) => ({
            label: t(labelKey),
            value,
          }))}
          onChange={(v) => onChange(parseInt(v, 10))}
        />
      </div>
    </div>
  );
};

/** Free colour pick; until one is made, a paler shade of our own car. */
export const CustomColorRow = ({
  value,
  playerColor,
  onChange,
}: {
  value: number | null;
  playerColor: number;
  onChange: (value: number | null) => void;
}) => {
  const t = useT('widgets/radar');
  const shown = value === null ? paler(hex(playerColor)) : hex(value);
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <div className="text-sm text-slate-300">
          {t('settings.rivalFill.title')}
        </div>
        <div className="text-xs text-slate-500">
          {value === null
            ? t('settings.rivalFill.palerShade')
            : t('settings.rivalFill.ownPick')}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {value !== null && (
          <button
            type="button"
            className="text-xs text-slate-400 hover:text-slate-200"
            onClick={() => onChange(null)}
          >
            {t('common:action.reset')}
          </button>
        )}
        <input
          type="color"
          aria-label={t('settings.rivalFill.title')}
          value={shown}
          onChange={(e) => onChange(parseInt(e.target.value.slice(1), 16))}
          className="w-10 h-8 bg-slate-700 rounded cursor-pointer"
        />
      </div>
    </div>
  );
};

interface SessionClass {
  name: string;
  color: number;
  carName: string;
}

/**
 * One row per class in the current session, so sizes can be tuned for the
 * field actually on track. Outside a session there is nothing to list.
 */
export const ClassSizeRows = ({
  classSizes,
  fallback,
  onChange,
}: {
  classSizes: Record<string, CarSize>;
  fallback: CarSize;
  onChange: (classSizes: Record<string, CarSize>) => void;
}) => {
  const t = useT('widgets/radar');
  const drivers = useSessionDrivers();
  const classes = useMemo(() => {
    const byName = new Map<string, SessionClass>();
    for (const driver of drivers ?? []) {
      // The radar sizes cars by the sim's class, not a league class.
      const name = driver.SimCarClassShortName ?? driver.CarClassShortName;
      if (driver.CarIsPaceCar === 1 || !name) continue;
      if (!byName.has(name)) {
        byName.set(name, {
          name,
          color: driver.CarClassColor,
          carName: driver.CarScreenName,
        });
      }
    }
    return [...byName.values()];
  }, [drivers]);

  if (classes.length === 0) {
    return (
      <p className="text-xs text-slate-400">
        {t('settings.classSizes.joinSession')}
      </p>
    );
  }

  const setSize = (name: string, size: CarSize | undefined) => {
    const others = Object.fromEntries(
      Object.entries(classSizes).filter(([key]) => key !== name)
    );
    onChange(size ? { ...others, [name]: size } : others);
  };

  return (
    <div className="space-y-3">
      {classes.map((carClass) => {
        const saved = classSizes[carClass.name];
        const size =
          saved ?? typicalCarSize(carClass.name, carClass.carName) ?? fallback;
        return (
          <div
            key={carClass.name}
            className="rounded border border-slate-700/60 p-2 space-y-2"
          >
            <div className="flex items-center gap-2">
              <span
                className="rounded-sm shrink-0"
                style={{
                  width: 12,
                  height: 12,
                  backgroundColor: hex(carClass.color),
                }}
              />
              <span className="text-sm text-slate-200 flex-1">
                {carClass.name}
              </span>
              {saved ? (
                <button
                  type="button"
                  className="text-xs text-slate-400 hover:text-slate-200"
                  onClick={() => setSize(carClass.name, undefined)}
                >
                  {t('common:action.reset')}
                </button>
              ) : (
                <span className="text-xs text-slate-500">
                  {t('settings.classSizes.typical')}
                </span>
              )}
            </div>
            <SettingSliderRow
              title={t('settings.classSizes.length')}
              value={size.length}
              units={t('common:unit.metre')}
              min={3}
              max={6}
              step={0.05}
              onChange={(length) => setSize(carClass.name, { ...size, length })}
            />
            <SettingSliderRow
              title={t('settings.classSizes.width')}
              value={size.width}
              units={t('common:unit.metre')}
              min={1.4}
              max={2.4}
              step={0.05}
              onChange={(width) => setSize(carClass.name, { ...size, width })}
            />
          </div>
        );
      })}
    </div>
  );
};

/** Free colour pick for a setting stored as a number. */
export const ColorPickRow = ({
  title,
  description,
  value,
  onChange,
}: {
  title: string;
  description?: string;
  value: number;
  onChange: (value: number) => void;
}) => (
  <div className="flex items-center justify-between gap-3">
    <div>
      <h4 className="text-md font-medium text-slate-300">{title}</h4>
      {description && <p className="text-sm text-slate-500">{description}</p>}
    </div>
    <input
      type="color"
      aria-label={title}
      value={hex(value)}
      onChange={(e) => onChange(parseInt(e.target.value.slice(1), 16))}
      className="w-10 h-8 bg-slate-700 rounded cursor-pointer shrink-0"
    />
  </div>
);

/** A number typed in, for the dev tuning. */
export const NumberRow = ({
  title,
  description,
  value,
  min,
  max,
  step,
  onChange,
}: {
  title: string;
  description?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) => (
  <div className="flex items-center justify-between gap-3">
    <div>
      <h4 className="text-sm font-mono text-slate-300">{title}</h4>
      {description && <p className="text-sm text-slate-500">{description}</p>}
    </div>
    <input
      type="number"
      aria-label={title}
      value={value}
      min={min}
      max={max}
      step={step}
      onChange={(e) => {
        const next = parseFloat(e.target.value);
        if (Number.isFinite(next)) {
          onChange(Math.min(max, Math.max(min, next)));
        }
      }}
      className="settings-field w-24  text-right shrink-0 font-mono"
    />
  </div>
);
