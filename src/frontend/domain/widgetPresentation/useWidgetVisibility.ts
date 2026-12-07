import { useContext } from 'react';
import type { SessionVisibilitySettings } from '@irdashies/types';
import { useSessionVisibility } from '@irdashies/context';
import { DemoModeContext } from '@irdashies/frontend/widgetDemo/demoable';

/**
 * Whether a widget shows: its session visibility setting and every condition
 * hold. Demo Mode and the settings previews always show the widget, so it can
 * be placed and styled whatever the demo world is doing.
 */
export const useWidgetVisibility = (
  sessionVisibility: SessionVisibilitySettings | undefined,
  ...conditions: boolean[]
): boolean => {
  const alwaysVisible = useContext(DemoModeContext);
  const sessionVisible = useSessionVisibility(sessionVisibility);
  return alwaysVisible || (sessionVisible && conditions.every(Boolean));
};
