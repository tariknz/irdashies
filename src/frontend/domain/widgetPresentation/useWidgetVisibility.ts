import { useContext } from 'react';
import type { SessionVisibilitySettings } from '@irdashies/types';
import { useSessionVisibility } from '@irdashies/context';
import { DemoModeContext } from '@irdashies/frontend/widgetDemo/demoable';

export const useWidgetVisibility = (
  sessionVisibility: SessionVisibilitySettings | undefined,
  ...conditions: boolean[]
): boolean => {
  const alwaysVisible = useContext(DemoModeContext);
  const sessionVisible = useSessionVisibility(sessionVisibility);
  return alwaysVisible || (sessionVisible && conditions.every(Boolean));
};
