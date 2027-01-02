import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getWidgetDefaultConfig } from '@irdashies/types';
import { Battle } from './Battle';

const mocks = vi.hoisted(() => ({ privateQualifying: false }));

const entry = (carIdx: number, name: string, classPosition: number) => ({
  carIdx,
  isPlayer: carIdx === 0,
  classPosition,
  onTrack: true,
  onPitRoad: false,
  carClass: { id: 1, name: 'GT3', color: 0xffffff },
  driver: { name, carNum: String(carIdx) },
});

const standings = [
  entry(1, 'Car Ahead', 1),
  entry(0, 'Own Car', 2),
  entry(2, 'Car Behind', 3),
];

vi.mock('@irdashies/context', () => ({
  trackStateSelectors: { privateQualifying: 'privateQualifying' },
  useTrackStateSelector: () => mocks.privateQualifying,
  useTrackStateSnapshot: () => ({ displayUnits: 1 }),
  useSessionStore: () => -1,
  useDrivingState: () => ({ isDriving: true }),
  useSessionVisibility: () => true,
  usePitLap: () => [],
  useCarLap: () => [],
  useFocusCarIdx: () => 0,
  useGeneralSettings: () => undefined,
  useLapHistorySnapshot: () => undefined,
  useWeekendInfoNumCarClasses: () => 1,
  useCarIdxSpeed: () => [],
}));

vi.mock('@irdashies/domain', () => ({
  useHighlightColor: () => 0,
  useDriverRelatives: () => [],
  useDriverStandings: () => standings,
  useDriverLivePositions: () => ({}),
  lastLineGap: () => null,
}));

vi.mock('./hooks/useBattleSettings', () => ({
  useBattleSettings: () => getWidgetDefaultConfig('battle'),
}));

describe('Battle', () => {
  beforeEach(() => {
    mocks.privateQualifying = false;
  });

  it('shows the class neighbours', () => {
    render(<Battle />);

    expect(screen.getByText('Car Ahead')).toBeTruthy();
    expect(screen.getByText('Own Car')).toBeTruthy();
    expect(screen.getByText('Car Behind')).toBeTruthy();
  });

  it('shows only the player in a private qualifying', () => {
    mocks.privateQualifying = true;
    render(<Battle />);

    expect(screen.getByText('Own Car')).toBeTruthy();
    expect(screen.queryByText('Car Ahead')).toBeNull();
    expect(screen.queryByText('Car Behind')).toBeNull();
  });
});
