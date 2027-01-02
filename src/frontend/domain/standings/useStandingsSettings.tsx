import type { StandingsWidgetSettings } from '@irdashies/types';
import { useWidgetConfig } from '../widgetInstance';

type StandingsConfig = StandingsWidgetSettings['config'];

export const useStandingsSettings = () =>
  useWidgetConfig('standings') as StandingsConfig;
