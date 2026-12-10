import { useMemo } from 'react';
import type { RadarConfig } from '@irdashies/types';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import { useRadarPreviewFrame } from './hooks/useRadarPreviewFrame';
import {
  radarCustomFill,
  useRadarScene,
  type RadarScene,
} from './hooks/useRadarScene';
import { previewAppearance, radarPreviewFrame } from './radarPreviewScene';

const useDemoRadarScene = (
  settings: RadarConfig,
  sessionVisible: boolean
): RadarScene => {
  const live = useRadarScene.live(settings, sessionVisible);
  const frame = useRadarPreviewFrame(true) ?? radarPreviewFrame(0);
  const customFill = radarCustomFill(settings);
  const focusSize = useMemo(
    () => ({ length: settings.carLength, width: settings.carWidth }),
    [settings.carLength, settings.carWidth]
  );
  const appearance = useMemo(
    () => previewAppearance(settings.rivalColorMode, customFill, focusSize),
    [settings.rivalColorMode, customFill, focusSize]
  );
  return {
    ...live,
    frame,
    appearance,
    geometry: null,
    focusSize,
    metric: true,
  };
};

export default defineWidgetDemo('radar', [
  demoValue(useRadarScene, useDemoRadarScene),
]);
