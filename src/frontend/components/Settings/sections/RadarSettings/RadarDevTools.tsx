import { useEffect, useState } from 'react';
import {
  RADAR_ARC_STYLES,
  RADAR_OVERLAP_THRESHOLDS,
  RADAR_PROFILE_KEYS,
  RADAR_RIVAL_COLOR_MODES,
  getWidgetDefaultConfig,
  type RadarConfig,
} from '@irdashies/types';
import { isValidSize, type CarSize } from '@irdashies/domain/radar/carSizes';
import { useT, type Translate } from '@irdashies/i18n';

const RADAR_DEFAULTS = getWidgetDefaultConfig('radar');
const PROFILE_DEFAULTS: Record<string, unknown> = Object.fromEntries(
  RADAR_PROFILE_KEYS.map((key) => [key, RADAR_DEFAULTS[key]])
);

const kindOf = (value: unknown) =>
  Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;

/** Types of the settings that default to null (ovalProfile is checked apart). */
const NULLABLE_KINDS: Record<string, string> = { rivalCustomColor: 'number' };

/** Settings that take one of a few words. */
const CHOICES: Record<string, readonly string[]> = {
  warningArcStyle: RADAR_ARC_STYLES,
  diveArcStyle: RADAR_ARC_STYLES,
  hazardArcStyle: RADAR_ARC_STYLES,
  overlapThreshold: RADAR_OVERLAP_THRESHOLDS,
  rivalColorMode: RADAR_RIVAL_COLOR_MODES,
};

/** Each value, nested ones included, whose type differs from its default. */
const wrongTypes = (
  value: Record<string, unknown>,
  defaults: Record<string, unknown>,
  t: Translate,
  prefix = ''
): string[] =>
  Object.entries(value).flatMap(([key, item]) => {
    const fallback = defaults[key];
    const path = prefix + key;
    if (fallback === null) {
      // Off by default, so the default says nothing about the type.
      const kind = NULLABLE_KINDS[key];
      return item === null || kindOf(item) === kind
        ? []
        : [t('settings.import.expectedOrNull', { path, kind })];
    }
    if (fallback === undefined) return [];
    if (kindOf(item) !== kindOf(fallback)) {
      return [t('settings.import.expected', { path, kind: kindOf(fallback) })];
    }
    const choices = CHOICES[key];
    if (choices && !choices.includes(item as string)) {
      return [
        t('settings.import.expectedOneOf', {
          path,
          choices: choices.join(', '),
        }),
      ];
    }
    return kindOf(fallback) === 'object'
      ? wrongTypes(
          item as Record<string, unknown>,
          fallback as Record<string, unknown>,
          t,
          `${path}.`
        )
      : [];
  });

/**
 * Every pasted value that would be saved wrong. The oval profile (null until
 * used) and the class sizes (keyed by class name) have no default to compare
 * with, so each is checked against what it holds.
 */
const wrongSettings = (
  settings: Record<string, unknown>,
  t: Translate
): string[] => {
  const { ovalProfile, classSizes, ...rest } = settings;
  const wrong = wrongTypes(rest, { ...RADAR_DEFAULTS }, t);
  if (ovalProfile != null) {
    if (kindOf(ovalProfile) !== 'object') {
      wrong.push(t('settings.import.ovalProfileNotObject'));
    } else {
      const profile = ovalProfile as Record<string, unknown>;
      for (const key of Object.keys(profile)) {
        if (!(key in PROFILE_DEFAULTS)) {
          wrong.push(t('settings.import.notOvalSetting', { key }));
        }
      }
      wrong.push(...wrongTypes(profile, PROFILE_DEFAULTS, t, 'ovalProfile.'));
    }
  }
  if (classSizes !== undefined) {
    if (kindOf(classSizes) !== 'object') {
      wrong.push(t('settings.import.classSizesNotObject'));
    } else {
      const sizes = classSizes as Record<string, unknown>;
      for (const [name, size] of Object.entries(sizes)) {
        if (!isValidSize(size as CarSize)) {
          wrong.push(t('settings.import.classSizesIncomplete', { name }));
        }
      }
    }
  }
  return wrong;
};

const BUTTON =
  'px-3 py-1 text-sm bg-settings-control hover:bg-settings-hover text-slate-300 rounded-md transition-colors';

/** The radar config as JSON, to copy out or paste back in. */
export const ConfigJson = ({
  config,
  onApply,
}: {
  config: RadarConfig;
  onApply: (change: Partial<RadarConfig>) => void;
}) => {
  const t = useT('widgets/radar');
  const current = JSON.stringify(config, null, 2);
  const [text, setText] = useState(current);
  const [edited, setEdited] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!edited) setText(current);
  }, [current, edited]);

  const apply = () => {
    try {
      const parsed: unknown = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        setMessage(t('settings.import.expectedObject'));
        return;
      }
      const unknown = Object.keys(parsed).filter(
        (key) => !(key in RADAR_DEFAULTS)
      );
      if (unknown.length) {
        setMessage(
          t('settings.import.unknownSettings', { settings: unknown.join(', ') })
        );
        return;
      }
      // A wrong type would be saved as is and break the radar, e.g. a null
      // tuning drops every tuning default when spread over them.
      const wrong = wrongSettings(parsed as Record<string, unknown>, t);
      if (wrong.length) {
        setMessage(
          t('settings.import.wrongType', { settings: wrong.join(', ') })
        );
        return;
      }
      onApply(parsed as Partial<RadarConfig>);
      setEdited(false);
      setMessage(t('settings.import.applied'));
    } catch (error) {
      setMessage(
        t('settings.import.notValidJson', { message: (error as Error).message })
      );
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setMessage(t('settings.export.copied'));
    } catch {
      setMessage(t('settings.export.copyFailed'));
    }
  };

  return (
    <div className="space-y-2">
      <h4 className="text-md font-medium text-slate-300">
        {t('settings.exportImport')}
      </h4>
      <textarea
        aria-label={t('settings.export.json.ariaLabel')}
        spellCheck={false}
        className="settings-field w-full h-48 font-mono"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setEdited(true);
          setMessage(null);
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={BUTTON} onClick={copy}>
          {t('common:action.copy')}
        </button>
        <button type="button" className={BUTTON} onClick={apply}>
          {t('settings.import.applyPasted')}
        </button>
        {edited && (
          <button
            type="button"
            className={BUTTON}
            onClick={() => {
              setEdited(false);
              setMessage(null);
            }}
          >
            {t('settings.discard')}
          </button>
        )}
        {message && <span className="text-xs text-slate-400">{message}</span>}
      </div>
    </div>
  );
};
