import type { StandingsBadgeFormat } from '@irdashies/types';

export const IRACING_BADGE_FORMATS = [
  'license-color-fullrating-combo',
  'fullrating-color-no-license',
  'rating-color-no-license',
  'license-color-fullrating-bw',
  'license-color-rating-bw',
  'rating-only-color-rating-bw',
  'license-color-rating-bw-no-license',
  'license-bw-rating-bw',
  'rating-only-bw-rating-bw',
  'license-bw-rating-bw-no-license',
  'rating-bw-no-license',
  'fullrating-bw-no-license',
] as const satisfies readonly StandingsBadgeFormat[];

export const RELATIVE_BADGE_FORMATS = IRACING_BADGE_FORMATS.filter(
  (format) => format !== 'rating-only-color-rating-bw'
);
