import { CarLeftRight } from '@irdashies/types';
import {
  defineWidgetDemo,
  demoValue,
} from '@irdashies/frontend/widgetDemo/demoable';
import {
  useBlindSpotMonitor,
  type BlindSpotMonitorState,
} from './hooks/useBlindSpotMonitor';

const DEMO_STATE: BlindSpotMonitorState = {
  isOnTrack: true,
  show: true,
  leftState: CarLeftRight.CarLeft,
  rightState: CarLeftRight.Cars2Right,
  leftPercent: 0,
  rightPercent: 0,
  disableTransition: true,
};

const useDemoBlindSpotMonitor = (): BlindSpotMonitorState => DEMO_STATE;

export default defineWidgetDemo('blindspotmonitor', [
  demoValue(useBlindSpotMonitor, useDemoBlindSpotMonitor),
]);
