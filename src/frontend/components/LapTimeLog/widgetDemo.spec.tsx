import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getWidgetDefaultConfig } from '@irdashies/types';
import { formatTime } from '@irdashies/utils/time';
import { WithWidgetDemo } from '@irdashies/frontend/widgetDemo/demoable';
import { getDemoLapTimeLogData } from './demoData';

vi.mock('@irdashies/context', () => ({
  useDrivingState: () => ({ isDriving: true }),
  useFocusCarIdx: () => 0,
  useSessionVisibility: () => true,
  useGeneralSettings: () => undefined,
  useDemoFrame: () => null,
}));
vi.mock('./hooks/useLapTimeLogSettings', () => ({
  useLapTimeLogSettings: () => getWidgetDefaultConfig('laptimelog'),
}));

import { LapTimeLog } from './LapTimeLog';
import lapTimeLogDemo from './widgetDemo';

describe('Lap Time Log demo data', () => {
  it('shows the demo laps through the widget', () => {
    render(
      <WithWidgetDemo demo={lapTimeLogDemo}>
        <LapTimeLog />
      </WithWidgetDemo>
    );
    const { lastlap } = getDemoLapTimeLogData();
    expect(screen.getAllByText(formatTime(lastlap)).length).toBeGreaterThan(0);
  });
});
