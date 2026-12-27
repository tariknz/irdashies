import type { Translate } from '@irdashies/i18n';

const TIME_KEYS = {
  short: {
    hours: 'common:timeWithUnit.hours',
    minutes: 'common:timeWithUnit.minutes',
    seconds: 'common:timeWithUnit.seconds',
  },
  minimal: {
    hours: 'common:timeWithUnit.hours.short',
    minutes: 'common:timeWithUnit.minutes.short',
    seconds: 'common:timeWithUnit.seconds.short',
  },
} as const;

// compact=true (total time): trims trailing zero components, never shows seconds
// compact=false (elapsed/remaining): always shows full HH:MM:SS
export const formatTotalTime = (
  seconds: number,
  totalFormat: 'hh:mm' | 'minimal',
  compact: boolean,
  labelStyle: 'none' | 'short' | 'minimal',
  t: Translate
): string => {
  if (seconds < 0) return '-';
  const totalSecs = Math.floor(seconds);
  const hours = Math.floor(totalSecs / 3600);
  const minutes = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;

  let result: string;
  if (totalFormat === 'hh:mm') {
    if (compact && minutes === 0 && hours > 0) {
      result = String(hours).padStart(2, '0');
    } else {
      result = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
      if (!compact) result += `:${String(secs).padStart(2, '0')}`;
    }
  } else {
    // minimal
    if (compact) {
      if (hours > 0) {
        if (minutes === 0) {
          result = `${hours}`;
        } else if (secs > 0) {
          result = `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
        } else {
          result = `${hours}:${String(minutes).padStart(2, '0')}`;
        }
      } else {
        result =
          secs > 0
            ? `${minutes}:${String(secs).padStart(2, '0')}`
            : `${minutes}`;
      }
    } else {
      // elapsed/remaining: trim leading zero components
      if (hours > 0) {
        result = `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      } else if (minutes > 0) {
        result = `${minutes}:${String(secs).padStart(2, '0')}`;
      } else {
        result = `${secs}`;
      }
    }
  }

  const keys = labelStyle === 'none' ? undefined : TIME_KEYS[labelStyle];
  // Also for a saved style this build does not know.
  if (!keys) return result;
  const unit = hours > 0 ? 'hours' : minutes > 0 ? 'minutes' : 'seconds';
  return t(keys[unit], { time: result });
};
