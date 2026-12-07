import { useDemoFrame } from '@irdashies/frontend/widgetDemo/demoFrame';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import { getDemoLapTimeLogData } from './demoData';
import { useLapTimeLog, type LapTimeLogData } from './hooks/useLapTimeLog';
import { useLapTimeLogSettings } from './hooks/useLapTimeLogSettings';

const useDemoLapTimeLog = (): LapTimeLogData => {
  const settings = useLapTimeLogSettings();
  const frame = useDemoFrame(true, getDemoLapTimeLogData);
  return { ...(frame ?? getDemoLapTimeLogData()), settings };
};

export default defineWidgetDemo('laptimelog', [
  demoValue(useLapTimeLog, useDemoLapTimeLog),
]);
