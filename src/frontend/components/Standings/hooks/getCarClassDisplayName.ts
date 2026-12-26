import type { Driver } from '@irdashies/types';
import type { Translate } from '@irdashies/i18n';
import type { CarClassStats } from './useCarClassStats';

const CAR_CATEGORY_BY_ID: Readonly<Record<number, string>> = {
  // GT3
  132: 'GT3',
  133: 'GT3',
  156: 'GT3',
  169: 'GT3',
  173: 'GT3',
  184: 'GT3',
  185: 'GT3',
  188: 'GT3',
  194: 'GT3',
  206: 'GT3',

  // LMP2
  128: 'LMP2',

  // GTP
  159: 'GTP',
  168: 'GTP',
  170: 'GTP',
  174: 'GTP',
  196: 'GTP',
};

const nonEmpty = (value: string | null | undefined) => value?.trim() || null;

/**
 * The name the session gives a class, or one known for its cars. Undefined
 * when there is none: the widget then words "Class N" when it draws it, so a
 * held value never keeps the text of another language.
 */
export const getCarClassDisplayName = (
  drivers: Driver[]
): string | undefined => {
  const suppliedName = drivers
    .map((driver) => nonEmpty(driver.CarClassShortName))
    .find((name): name is string => name !== null);
  if (suppliedName) return suppliedName;

  const categories = new Set(
    drivers.map((driver) => CAR_CATEGORY_BY_ID[driver.CarID])
  );
  if (categories.size === 1) {
    const category = categories.values().next().value;
    if (category) return category;
  }

  const carIds = new Set(drivers.map((driver) => driver.CarID));
  if (carIds.size === 1) {
    const modelName = drivers
      .map((driver) => nonEmpty(driver.CarScreenNameShort))
      .find((name): name is string => name !== null);
    if (modelName) return modelName;
  }

  return undefined;
};

/** The class header's name, "Class N" in the widget's language without one. */
export const carClassLabel = (
  stats: CarClassStats | undefined,
  classId: number | string,
  t: Translate
): string | undefined =>
  stats && (stats.shortName ?? t('classNumber', { number: classId }));
