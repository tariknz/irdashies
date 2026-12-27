import type { ReactNode } from 'react';
import { useT } from '@irdashies/i18n';

/**
 * True when `value` differs from `defaults`, looking only at the keys the
 * defaults have. A missing value counts as the default, since saved configs
 * are merged with the defaults on load.
 */
export const differsFromDefault = (
  value: unknown,
  defaults: unknown
): boolean => {
  if (value === undefined) return false;
  if (Array.isArray(defaults)) {
    return JSON.stringify(value) !== JSON.stringify(defaults);
  }
  if (defaults && typeof defaults === 'object') {
    const saved = (value ?? {}) as Record<string, unknown>;
    return Object.entries(defaults).some(([key, fallback]) =>
      differsFromDefault(saved[key], fallback)
    );
  }
  return value !== defaults;
};

const ChangedDot = ({
  settings,
  onReset,
}: {
  settings: string;
  onReset: () => void;
}) => {
  const t = useT('settings');
  return (
    <button
      type="button"
      title={t('page.changed.title')}
      aria-label={t('page.changed.ariaLabel', { settings })}
      className="absolute -left-6 -top-0.5 flex h-6 w-6 items-center justify-center rounded group"
      onClick={onReset}
    >
      <span className="h-2 w-2 rounded-full bg-accent-400 group-hover:bg-accent-300" />
    </button>
  );
};

/**
 * Radar's changed marker for any settings page: wrap a row with the config
 * keys it edits, and an accent dot shows while any of them differs from the
 * default. Clicking the dot puts them back.
 */
export const changeMarker =
  <T extends object>(
    config: T,
    defaults: T,
    set: (change: Partial<T>) => void
  ) =>
  (keys: (keyof T)[], children: ReactNode) => {
    const changed = keys.some((key) =>
      differsFromDefault(config[key], defaults[key])
    );
    return (
      <div className="relative">
        {changed && (
          <ChangedDot
            settings={keys.join(', ')}
            onReset={() =>
              set(
                Object.fromEntries(
                  keys.map((key) => [key, defaults[key]])
                ) as Partial<T>
              )
            }
          />
        )}
        {children}
      </div>
    );
  };
