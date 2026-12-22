import type { RadarHazardKind } from '@irdashies/types';
import { canvasFontStack, type Translate } from '@irdashies/i18n';

/** Stands for a number in a looked-up text, until a frame fills it in. */
const FIRST = '\uE000';
const SECOND = '\uE001';

/** The words on the radar, looked up once per language, never while drawing. */
export interface RadarText {
  fonts: string;
  hazard: Readonly<Record<RadarHazardKind, string>>;
  pace: string;
  paceCarNumber: string;
  pole: Readonly<Record<'left' | 'right', string>>;
  metres: string;
  feet: string;
  kilometresPerHour: string;
  milesPerHour: string;
  dive: string;
}

export const radarText = (t: Translate, language: string): RadarText => ({
  fonts: canvasFontStack(language),
  hazard: {
    crash: t('draw.hazard.crash.short'),
    slow: t('draw.hazard.slow.short'),
    off: t('draw.hazard.off.short'),
    rejoin: t('draw.hazard.rejoin.short'),
  },
  pace: t('draw.pace.short'),
  paceCarNumber: t('draw.paceCarNumber.short'),
  pole: {
    left: t('draw.pole.left.short'),
    right: t('draw.pole.right.short'),
  },
  metres: t('common:measure.metres.short', { value: FIRST }),
  feet: t('common:measure.feet.short', { value: FIRST }),
  kilometresPerHour: t('common:measure.kilometresPerHour', { value: FIRST }),
  milesPerHour: t('common:measure.milesPerHour', { value: FIRST }),
  dive: t('draw.dive.short', { closing: FIRST, seconds: SECOND }),
});

/** Puts the numbers in one of the texts above. */
export const fillText = (
  text: string,
  first: string | number,
  second: string | number = ''
): string => text.replace(FIRST, String(first)).replace(SECOND, String(second));
