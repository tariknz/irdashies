import {
  DEFAULT_SIM_WIDGET_SUPPORT,
  widgetDisabledMessage,
} from '@irdashies/types';
import type { Translate } from '@irdashies/i18n';

/**
 * Why a widget is off for the running sim, or null when it is available. The
 * message is translated unless the user's compatibility file has its own.
 */
export const simDisabledText = (
  t: Translate,
  ...widget: Parameters<typeof widgetDisabledMessage>
): string | null => {
  const message = widgetDisabledMessage(...widget);
  return message === DEFAULT_SIM_WIDGET_SUPPORT.message
    ? t('simSupport.widgetNotCompatible')
    : message;
};
