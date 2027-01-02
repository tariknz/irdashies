import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CarSystemsConfig, CarSystemsSnapshot } from '@irdashies/types';
import * as Context from '@irdashies/context';
import { CarSystems } from './CarSystems';

vi.mock('@irdashies/context', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@irdashies/context')>();
  return {
    ...actual,
    useCarSystemsSnapshot: vi.fn(),
    useDrivingState: vi.fn(),
    useGeneralSettings: vi.fn(),
    useSessionVisibility: vi.fn(),
    useSessionStore: vi.fn(),
    useDriverCarIdx: vi.fn(),
  };
});

const DEFAULT_SETTINGS = {
  layout: 'classic',
  labelStyle: 'filled',
  rows: ['dcBrakeBias', 'dcABS'],
  showUnsupportedRows: true,
  showOffRows: true,
  background: { opacity: 80 },
  showOnlyWhenOnTrack: false,
} satisfies Partial<CarSystemsConfig>;

// Prefixed so Vitest allows the hoisted vi.mock factory to close over it.
const mockSettings: Partial<CarSystemsConfig> = { ...DEFAULT_SETTINGS };

vi.mock('./hooks/useCarSystemsSettings', () => ({
  useCarSystemsSettings: () => mockSettings,
}));

const snapshot: CarSystemsSnapshot = {
  adjustments: [
    {
      key: 'dcBrakeBias',
      value: 54.5,
      isOff: false,
      precision: 1,
      unit: '%',
    },
    {
      key: 'dcABS',
      value: 3,
      isOff: false,
      precision: 0,
    },
  ],
  discovered: true,
  sessionNum: 0,
  version: 1,
};

const inCar = (carPath: string | undefined) => {
  vi.mocked(Context.useDriverCarIdx).mockReturnValue(2);
  // The store is read with a selector, so the mock has to apply it rather than
  // hand back the whole state - otherwise every lookup silently reads
  // undefined and the test passes for the wrong reason.
  vi.mocked(Context.useSessionStore).mockImplementation(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ((selector: (state: any) => unknown) =>
      selector({
        session: {
          DriverInfo: {
            Drivers: carPath ? [{ CarIdx: 2, CarPath: carPath }] : [],
          },
        },
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      })) as any
  );
};

describe('CarSystems', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(mockSettings, DEFAULT_SETTINGS);
    vi.mocked(Context.useCarSystemsSnapshot).mockReturnValue(snapshot);
    vi.mocked(Context.useDrivingState).mockReturnValue({
      isDriving: true,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    vi.mocked(Context.useGeneralSettings).mockReturnValue(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { compactMode: 'normal' } as any
    );
    vi.mocked(Context.useSessionVisibility).mockReturnValue(true);
  });

  it.each([
    'toyotagr86',
    'bmwm2g87',
    'renaultcliocup',
    'caterham caterham420r',
  ])(
    'only hides fixed brake bias on %s when unavailable systems are hidden',
    (carPath) => {
      inCar(carPath);
      const { rerender } = render(<CarSystems />);
      expect(screen.getByText('54.5%')).toBeInTheDocument();

      mockSettings.showUnsupportedRows = false;
      rerender(<CarSystems />);
      expect(screen.queryByText('BB')).not.toBeInTheDocument();
      expect(screen.queryByText('54.5%')).not.toBeInTheDocument();
      expect(screen.getByText('ABS')).toBeInTheDocument();
    }
  );

  it('keeps the rear valve and restores the same bias reading on a car change', () => {
    mockSettings.rows = ['dcBrakeBias', 'dcPeakBrakeBias'];
    mockSettings.showUnsupportedRows = false;
    mockSettings.layout = 'brakeBias';
    vi.mocked(Context.useCarSystemsSnapshot).mockReturnValue({
      ...snapshot,
      adjustments: [
        { ...snapshot.adjustments[0], value: 50 },
        { key: 'dcPeakBrakeBias', value: 7, precision: 0, isOff: false },
      ],
    });
    inCar('Caterham Caterham420R');
    const { rerender } = render(<CarSystems />);
    expect(screen.queryByText('50.0%')).not.toBeInTheDocument();
    expect(screen.getByText('RBV')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();

    inCar('audirs3lms');
    rerender(<CarSystems />);
    expect(screen.getByText('50.0%')).toBeInTheDocument();
    expect(screen.getByText('RBV')).toBeInTheDocument();
  });

  it('keeps the classic headers as the number of supported systems changes', () => {
    inCar('bmwm4gt3');
    mockSettings.showUnsupportedRows = false;
    const { rerender } = render(<CarSystems />);
    expect(screen.getByText('BB')).toHaveClass('bg-red-600');
    expect(screen.getByText('ABS')).toHaveClass('bg-green-600');

    vi.mocked(Context.useCarSystemsSnapshot).mockReturnValue({
      ...snapshot,
      adjustments: snapshot.adjustments.slice(0, 1),
    });
    rerender(<CarSystems />);
    expect(screen.getByText('BB')).toHaveClass('bg-red-600');
    expect(screen.queryByText('ABS')).not.toBeInTheDocument();
  });

  it('outlines Classic labels without filling them and mutes unavailable systems', () => {
    inCar('bmwm4gt3');
    mockSettings.rows = ['dcBrakeBias', 'dcABS', 'dcTractionControl'];
    mockSettings.labelStyle = 'outline';
    render(<CarSystems />);
    expect(screen.getByText('BB')).toHaveClass('inset-ring-red-400');
    expect(screen.getByText('BB')).not.toHaveClass('bg-red-600');
    expect(screen.getByText('ABS')).toHaveClass('inset-ring-green-400');
    expect(screen.getByText('TC')).toHaveClass('inset-ring-slate-500/60');
    expect(screen.getByText('--')).toBeInTheDocument();
  });

  it('keeps focus mode with more than five systems and with bias hidden', () => {
    inCar('bmwm4gt3');
    mockSettings.layout = 'brakeBias';
    mockSettings.rows = [
      'dcABS',
      'dcBrakeBias',
      'dcTractionControl',
      'dcTractionControl2',
      'dcThrottleShape',
      'dcEnginePower',
    ];
    const { rerender } = render(<CarSystems />);
    expect(screen.getByText('Brake Bias')).toBeInTheDocument();
    expect(screen.getByText('54.5%')).toBeInTheDocument();
    expect(screen.getByText('PWR')).toBeInTheDocument();

    vi.mocked(Context.useCarSystemsSnapshot).mockReturnValue({
      ...snapshot,
      adjustments: snapshot.adjustments.slice(1),
    });
    rerender(<CarSystems />);
    expect(screen.getByText('Brake Bias')).toBeInTheDocument();
    expect(screen.getAllByText('--')).toHaveLength(5);

    mockSettings.showUnsupportedRows = false;
    rerender(<CarSystems />);
    expect(screen.queryByText('Brake Bias')).not.toBeInTheDocument();
    expect(screen.getByText('ABS')).not.toHaveClass('bg-green-600');
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('uses the catalogue name on a car that does not rename the channel', () => {
    inCar('bmwm4gt3');

    render(<CarSystems />);

    expect(screen.getByText('ABS')).toBeInTheDocument();
    expect(screen.queryByText('MIGR')).not.toBeInTheDocument();
  });

  it('uses the car-specific name where the car renames the channel', () => {
    inCar('cadillacvseriesrgtp');

    render(<CarSystems />);

    expect(screen.getByText('MIGR')).toBeInTheDocument();
    expect(screen.queryByText('ABS')).not.toBeInTheDocument();
  });

  it('still shows the value under the renamed header', () => {
    inCar('cadillacvseriesrgtp');

    render(<CarSystems />);

    // The rename is cosmetic - the row is still matched on dcABS, so a car
    // that renames it must not end up with a blanked-out column.
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('does not let dcPeakBrakeBias overwrite the brake bias column', () => {
    // The W13 publishes both: a live 52% bias and a migration dial reading 3.
    // Folding them into one column showed the migration setting as the bias.
    vi.mocked(Context.useCarSystemsSnapshot).mockReturnValue({
      ...snapshot,
      adjustments: [
        {
          key: 'dcBrakeBias',
          value: 52,
          isOff: false,
          precision: 1,
          unit: '%',
        },
        {
          key: 'dcPeakBrakeBias',
          value: 3,
          isOff: false,
          precision: 0,
        },
      ],
    });
    inCar('mercedesw13');

    render(<CarSystems />);

    // Under the old fold the bias column rendered the migration adjustment,
    // so it read a bare "3" - its own precision and no unit - rather than 52.0%.
    expect(screen.getByText('52.0%')).toBeInTheDocument();
    expect(screen.queryByText('3')).not.toBeInTheDocument();
  });

  it('hides a system the driver switched off when asked to', () => {
    vi.mocked(Context.useCarSystemsSnapshot).mockReturnValue({
      ...snapshot,
      adjustments: [
        {
          key: 'dcBrakeBias',
          value: 54.5,
          isOff: false,
          precision: 1,
          unit: '%',
        },
        {
          key: 'dcABS',
          value: 0,
          isOff: true,
          precision: 0,
        },
      ],
    });
    mockSettings.showOffRows = false;
    inCar('bmwm4gt3');

    render(<CarSystems />);

    expect(screen.getByText('BB')).toBeInTheDocument();
    expect(screen.queryByText('ABS')).not.toBeInTheDocument();
  });

  it('keeps a switched-off system by default', () => {
    // Off and unsupported are different facts, so turning off one filter must
    // not quietly take the other's rows with it.
    vi.mocked(Context.useCarSystemsSnapshot).mockReturnValue({
      ...snapshot,
      adjustments: [
        {
          key: 'dcABS',
          value: 0,
          isOff: true,
          precision: 0,
        },
      ],
    });
    mockSettings.showUnsupportedRows = false;
    inCar('bmwm4gt3');

    render(<CarSystems />);

    expect(screen.getByText('ABS')).toBeInTheDocument();
  });

  it('falls back to the catalogue name when session data has no player entry', () => {
    inCar(undefined);

    render(<CarSystems />);

    expect(screen.getByText('ABS')).toBeInTheDocument();
  });

  it('colors each changed value by direction and expires fields independently', () => {
    vi.useFakeTimers();
    try {
      inCar('bmwm4gt3');
      const { rerender } = render(<CarSystems />);
      expect(screen.queryByText('Increased')).not.toBeInTheDocument();
      expect(screen.queryByText('Decreased')).not.toBeInTheDocument();

      const changed = {
        ...snapshot,
        version: 2,
        adjustments: [
          { ...snapshot.adjustments[0], value: 55 },
          { ...snapshot.adjustments[1], value: 2 },
        ],
      };
      vi.mocked(Context.useCarSystemsSnapshot).mockReturnValue(changed);
      rerender(<CarSystems />);
      expect(screen.getByText('55.0%')).toHaveClass('text-green-300');
      expect(screen.getByText('2')).toHaveClass('text-red-300');
      expect(screen.getByText('Increased')).toBeInTheDocument();
      expect(screen.getByText('Decreased')).toBeInTheDocument();

      act(() => vi.advanceTimersByTime(1000));
      vi.mocked(Context.useCarSystemsSnapshot).mockReturnValue({
        ...changed,
        version: 3,
        adjustments: [
          changed.adjustments[0],
          { ...changed.adjustments[1], value: 3 },
        ],
      });
      rerender(<CarSystems />);
      expect(screen.getByText('3')).toHaveClass('text-green-300');
      expect(screen.queryByText('Decreased')).not.toBeInTheDocument();

      act(() => vi.advanceTimersByTime(2000));
      expect(screen.getByText('55.0%')).not.toHaveClass('text-green-300');
      expect(screen.getByText('3')).toHaveClass('text-green-300');

      act(() => vi.advanceTimersByTime(1000));
      expect(screen.getByText('3')).not.toHaveClass('text-green-300');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps first readings, session resets, and changes below display precision neutral', () => {
    inCar('bmwm4gt3');
    const { rerender } = render(<CarSystems />);

    vi.mocked(Context.useCarSystemsSnapshot).mockReturnValue({
      ...snapshot,
      version: 2,
      adjustments: [{ ...snapshot.adjustments[0], value: 54.51 }],
    });
    rerender(<CarSystems />);
    expect(screen.getByText('54.5%')).not.toHaveClass('text-green-300');

    vi.mocked(Context.useCarSystemsSnapshot).mockReturnValue({
      ...snapshot,
      version: 3,
      sessionNum: 1,
      adjustments: [{ ...snapshot.adjustments[0], value: 56 }],
    });
    rerender(<CarSystems />);
    expect(screen.getByText('56.0%')).not.toHaveClass('text-green-300');
  });
});
